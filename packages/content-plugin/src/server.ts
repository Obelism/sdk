import {
	base64url,
	createRemoteJWKSet,
	decodeProtectedHeader,
	jwtVerify,
	type JWTPayload,
	type ProtectedHeaderParameters,
} from 'jose'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { EMPTY } from '@noble/post-quantum/utils.js'

import { CONTENT_ORIGIN } from './index'

export const PLUGIN_TOKEN_TYPE = 'obelism-plugin+jwt'

const SECOND_FACTORS = [
	'totp',
	'recovery_code',
	'passkey',
	'delegated',
] as const

export type SecondFactor = (typeof SECOND_FACTORS)[number]

export type ContextTokenClaims = {
	pluginId: string
	userId: string
	organizationId: string
	spaceId: string
	environment: string
	role: string
	secondFactor?: SecondFactor
	// With the `entry:read` permission.
	entry?: { id: string; contentType: string | null }
}

export class ContextTokenError extends Error {
	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options)
		this.name = 'ContextTokenError'
	}
}

type KeyAlg = 'ES256' | 'ML-DSA-65'

type VerifyOptions = { pluginId: string; origin: string }

type Verifier = (token: string, options: VerifyOptions) => Promise<JWTPayload>

const JWKS_PATH = '/.well-known/plugin-jwks.json'
const JWKS_TTL_MS = 5 * 60 * 1000
const REFETCH_COOLDOWN_MS = 30 * 1000
const FETCH_TIMEOUT_MS = 5 * 1000

const es256KeySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

type MlDsaKey = { kid: string; pub: Uint8Array }

const mlDsaKeySets = new Map<string, { fetchedAt: number; keys: MlDsaKey[] }>()
const mlDsaFetching = new Map<string, Promise<MlDsaKey[]>>()
const mlDsaRefetches = new Map<string, number>()

const fetchMlDsaKeys = async (origin: string): Promise<MlDsaKey[]> => {
	let response: Response
	try {
		response = await fetch(new URL(JWKS_PATH, origin), {
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		})
	} catch {
		throw new ContextTokenError(`Could not fetch ${origin}${JWKS_PATH}`)
	}
	if (!response.ok) {
		throw new ContextTokenError(
			`Could not fetch ${origin}${JWKS_PATH}: ${response.status}`,
		)
	}
	const jwks = (await response.json()) as { keys?: unknown }
	if (!Array.isArray(jwks.keys)) {
		throw new ContextTokenError(`Malformed plugin JWKS at ${origin}`)
	}
	return jwks.keys.flatMap((key) => {
		if (
			typeof key === 'object' &&
			key !== null &&
			'kty' in key &&
			'alg' in key &&
			'kid' in key &&
			'pub' in key &&
			key.kty === 'AKP' &&
			key.alg === 'ML-DSA-65' &&
			typeof key.kid === 'string' &&
			typeof key.pub === 'string'
		) {
			return [{ kid: key.kid, pub: base64url.decode(key.pub) }]
		}
		return []
	})
}

// One fetch per origin, shared among concurrent verifiers.
const sharedFetchMlDsaKeys = (origin: string): Promise<MlDsaKey[]> => {
	const inFlight = mlDsaFetching.get(origin)
	if (inFlight) return inFlight
	const fetching = fetchMlDsaKeys(origin).finally(() =>
		mlDsaFetching.delete(origin),
	)
	mlDsaFetching.set(origin, fetching)
	return fetching
}

const pubOf = (keys: MlDsaKey[], kid: string): Uint8Array => {
	const hit = keys.find((key) => key.kid === kid)
	if (!hit) {
		throw new ContextTokenError(`Unknown plugin signing key "${kid}"`)
	}
	return hit.pub
}

const mlDsaKey = async (origin: string, kid: string): Promise<Uint8Array> => {
	const cached = mlDsaKeySets.get(origin)
	const cachedHit = cached?.keys.find((key) => key.kid === kid)

	if (cached && cachedHit && Date.now() - cached.fetchedAt < JWKS_TTL_MS) {
		return cachedHit.pub
	}

	const inFlight = mlDsaFetching.get(origin)
	if (inFlight) {
		try {
			return pubOf(await inFlight, kid)
		} catch (error) {
			if (cachedHit) return cachedHit.pub
			throw error
		}
	}

	// A refetch at most once per 30 s; a failed one counts too, so a missing
	// key (or a stale one) is served until the cooldown passes.
	if (Date.now() - (mlDsaRefetches.get(origin) ?? 0) < REFETCH_COOLDOWN_MS) {
		return pubOf(cached?.keys ?? [], kid)
	}

	mlDsaRefetches.set(origin, Date.now())
	let keys: MlDsaKey[]
	try {
		keys = await sharedFetchMlDsaKeys(origin)
	} catch (error) {
		if (cachedHit) return cachedHit.pub
		throw error
	}
	mlDsaKeySets.set(origin, { fetchedAt: Date.now(), keys })
	return pubOf(keys, kid)
}

const audienceMatches = (audience: unknown, pluginId: string): boolean =>
	typeof audience === 'string'
		? audience === pluginId
		: Array.isArray(audience) && audience.includes(pluginId)

const decodeJson = (part: string): unknown => {
	try {
		return JSON.parse(new TextDecoder().decode(base64url.decode(part)))
	} catch {
		throw new ContextTokenError('Plugin context token is not valid JSON')
	}
}

const toSecondFactor = (value: unknown): SecondFactor | undefined =>
	SECOND_FACTORS.includes(value as SecondFactor)
		? (value as SecondFactor)
		: undefined

// One record per signing algorithm, so dropping one later is deleting its
// entry and its cache.
const VERIFIERS: Record<KeyAlg, Verifier> = {
	ES256: async (token, { origin, pluginId }) => {
		let keys = es256KeySets.get(origin)
		if (!keys) {
			keys = createRemoteJWKSet(new URL(JWKS_PATH, origin))
			es256KeySets.set(origin, keys)
		}
		try {
			const { payload } = await jwtVerify(token, keys, {
				algorithms: ['ES256'],
				typ: PLUGIN_TOKEN_TYPE,
				issuer: origin,
				audience: pluginId,
				requiredClaims: ['exp'],
			})
			return payload
		} catch (cause) {
			throw new ContextTokenError('Plugin context token is invalid', { cause })
		}
	},
	'ML-DSA-65': async (token, { origin, pluginId }) => {
		const parts = token.split('.')
		if (parts.length !== 3) {
			throw new ContextTokenError('Plugin context token is not a compact JWS')
		}
		const [headerPart, payloadPart, signaturePart] = parts as [
			string,
			string,
			string,
		]
		const header = decodeJson(headerPart) as {
			typ?: unknown
			crit?: unknown
			kid?: unknown
		}
		const payload = decodeJson(payloadPart)
		if (header.typ !== PLUGIN_TOKEN_TYPE) {
			throw new ContextTokenError('Plugin context token has the wrong type')
		}
		if (header.crit !== undefined) {
			throw new ContextTokenError('Plugin context token has a "crit" header')
		}
		if (
			typeof payload !== 'object' ||
			payload === null ||
			Array.isArray(payload)
		) {
			throw new ContextTokenError(
				'Plugin context token payload is not an object',
			)
		}
		const claims = payload as Record<string, unknown>
		if (claims.iss !== origin) {
			throw new ContextTokenError(
				'Plugin context token was not signed by Content',
			)
		}
		if (!audienceMatches(claims.aud, pluginId)) {
			throw new ContextTokenError('Plugin context token is not for this plugin')
		}
		if (typeof claims.exp !== 'number') {
			throw new ContextTokenError('Plugin context token has no expiry')
		}
		if (claims.exp * 1000 <= Date.now()) {
			throw new ContextTokenError('Plugin context token has expired')
		}
		if (
			claims.nbf !== undefined &&
			(typeof claims.nbf !== 'number' || claims.nbf * 1000 > Date.now())
		) {
			throw new ContextTokenError('Plugin context token is not valid yet')
		}
		if (typeof header.kid !== 'string') {
			throw new ContextTokenError('Plugin context token has no "kid"')
		}
		const publicKey = await mlDsaKey(origin, header.kid)
		const valid = ml_dsa65.verify(
			base64url.decode(signaturePart),
			new TextEncoder().encode(`${headerPart}.${payloadPart}`),
			publicKey,
			{ context: EMPTY },
		)
		if (!valid) {
			throw new ContextTokenError('Plugin context token signature is invalid')
		}
		return claims as JWTPayload
	},
}

const toClaims = (
	pluginId: string,
	payload: JWTPayload,
): ContextTokenClaims => {
	if (
		typeof payload.sub !== 'string' ||
		typeof payload.org !== 'string' ||
		typeof payload.space !== 'string' ||
		typeof payload.env !== 'string' ||
		typeof payload.role !== 'string'
	) {
		throw new ContextTokenError(
			'Plugin context token is missing required claims',
		)
	}
	const claims: ContextTokenClaims = {
		pluginId,
		userId: payload.sub,
		organizationId: payload.org,
		spaceId: payload.space,
		environment: payload.env,
		role: payload.role,
	}
	const secondFactor = toSecondFactor(payload.second_factor)
	if (secondFactor !== undefined) {
		claims.secondFactor = secondFactor
	}
	if (typeof payload.entry === 'object' && payload.entry !== null) {
		claims.entry = payload.entry as { id: string; contentType: string | null }
	}
	return claims
}

// Verifies a context token a plugin's frame handed its backend: signed by
// Content (its JWKS at /.well-known/plugin-jwks.json), for this plugin, not
// expired. Throws ContextTokenError when it isn't.
export const verifyContextToken = async (
	token: string,
	{ pluginId, origin = CONTENT_ORIGIN }: { pluginId: string; origin?: string },
): Promise<ContextTokenClaims> => {
	let header: ProtectedHeaderParameters
	try {
		header = decodeProtectedHeader(token)
	} catch (cause) {
		throw new ContextTokenError('Plugin context token has an invalid header', {
			cause,
		})
	}
	const alg = header.alg
	if (alg === undefined || !Object.hasOwn(VERIFIERS, alg)) {
		throw new ContextTokenError(`Unsupported plugin token algorithm "${alg}"`)
	}
	const payload = await VERIFIERS[alg as KeyAlg](token, { pluginId, origin })
	return toClaims(pluginId, payload)
}
