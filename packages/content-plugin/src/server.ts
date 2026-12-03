import {
	base64url,
	createRemoteJWKSet,
	decodeProtectedHeader,
	jwtVerify,
	type JWTPayload,
} from 'jose'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { EMPTY } from '@noble/post-quantum/utils.js'

import { CONTENT_ORIGIN } from './index'

export const PLUGIN_TOKEN_TYPE = 'obelism-plugin+jwt'

export type SecondFactor = 'totp' | 'recovery_code' | 'passkey' | 'delegated'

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

type KeyAlg = 'ES256' | 'ML-DSA-65'

type VerifyOptions = { pluginId: string; origin: string }

type Verifier = {
	verify: (token: string, options: VerifyOptions) => Promise<JWTPayload>
}

const JWKS_PATH = '/.well-known/plugin-jwks.json'
const JWKS_TTL_MS = 5 * 60 * 1000
const REFETCH_COOLDOWN_MS = 30 * 1000

const es256KeySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

type MlDsaKey = { kid: string; pub: Uint8Array }

const mlDsaKeySets = new Map<string, { fetchedAt: number; keys: MlDsaKey[] }>()

const fetchMlDsaKeys = async (origin: string): Promise<MlDsaKey[]> => {
	let response: Response
	try {
		response = await fetch(new URL(JWKS_PATH, origin))
	} catch {
		throw new Error(`Could not fetch ${origin}${JWKS_PATH}`)
	}
	if (!response.ok) {
		throw new Error(`Could not fetch ${origin}${JWKS_PATH}: ${response.status}`)
	}
	const jwks = (await response.json()) as { keys?: unknown }
	if (!Array.isArray(jwks.keys)) {
		throw new Error(`Malformed plugin JWKS at ${origin}`)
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

// The key for `kid`, cached ~5 minutes per origin; a kid the cache doesn't
// know refetches at most once per 30 s, like jose's cooldown.
const mlDsaKey = async (origin: string, kid: string): Promise<Uint8Array> => {
	const cached = mlDsaKeySets.get(origin)
	if (cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS) {
		const hit = cached.keys.find((key) => key.kid === kid)
		if (hit) return hit.pub
		if (Date.now() - cached.fetchedAt < REFETCH_COOLDOWN_MS) {
			throw new Error(`Unknown plugin signing key "${kid}"`)
		}
	}
	const keys = await fetchMlDsaKeys(origin)
	mlDsaKeySets.set(origin, { fetchedAt: Date.now(), keys })
	const hit = keys.find((key) => key.kid === kid)
	if (!hit) {
		throw new Error(`Unknown plugin signing key "${kid}"`)
	}
	return hit.pub
}

const audienceMatches = (audience: unknown, pluginId: string): boolean =>
	typeof audience === 'string'
		? audience === pluginId
		: Array.isArray(audience) && audience.includes(pluginId)

// One record per signing algorithm, so dropping ES256 later is deleting its
// entry.
const VERIFIERS: Record<KeyAlg, Verifier> = {
	ES256: {
		verify: async (token, { origin, pluginId }) => {
			let keys = es256KeySets.get(origin)
			if (!keys) {
				keys = createRemoteJWKSet(new URL(JWKS_PATH, origin))
				es256KeySets.set(origin, keys)
			}
			const { payload } = await jwtVerify(token, keys, {
				algorithms: ['ES256'],
				typ: PLUGIN_TOKEN_TYPE,
				issuer: origin,
				audience: pluginId,
				requiredClaims: ['exp'],
			})
			return payload
		},
	},
	'ML-DSA-65': {
		verify: async (token, { origin, pluginId }) => {
			const parts = token.split('.')
			if (parts.length !== 3) {
				throw new Error('Plugin context token is not a compact JWS')
			}
			const [headerPart, payloadPart, signaturePart] = parts as [
				string,
				string,
				string,
			]
			let header: { typ?: unknown; crit?: unknown; kid?: unknown }
			let payload: unknown
			try {
				header = JSON.parse(
					new TextDecoder().decode(base64url.decode(headerPart)),
				)
				payload = JSON.parse(
					new TextDecoder().decode(base64url.decode(payloadPart)),
				)
			} catch {
				throw new Error('Plugin context token is not valid JSON')
			}
			if (header.typ !== PLUGIN_TOKEN_TYPE) {
				throw new Error('Plugin context token has the wrong type')
			}
			if (header.crit !== undefined) {
				throw new Error('Plugin context token has a "crit" header')
			}
			if (
				typeof payload !== 'object' ||
				payload === null ||
				Array.isArray(payload)
			) {
				throw new Error('Plugin context token payload is not an object')
			}
			const claims = payload as Record<string, unknown>
			if (claims.iss !== origin) {
				throw new Error('Plugin context token was not signed by Content')
			}
			if (!audienceMatches(claims.aud, pluginId)) {
				throw new Error('Plugin context token is not for this plugin')
			}
			if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) {
				throw new Error('Plugin context token has expired')
			}
			if (typeof claims.nbf === 'number' && claims.nbf * 1000 > Date.now()) {
				throw new Error('Plugin context token is not valid yet')
			}
			if (typeof header.kid !== 'string') {
				throw new Error('Plugin context token has no "kid"')
			}
			const publicKey = await mlDsaKey(origin, header.kid)
			const valid = ml_dsa65.verify(
				base64url.decode(signaturePart),
				new TextEncoder().encode(`${headerPart}.${payloadPart}`),
				publicKey,
				{ context: EMPTY },
			)
			if (!valid) {
				throw new Error('Plugin context token signature is invalid')
			}
			return claims as JWTPayload
		},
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
		throw new Error('Plugin context token is missing required claims')
	}
	const claims: ContextTokenClaims = {
		pluginId,
		userId: payload.sub,
		organizationId: payload.org,
		spaceId: payload.space,
		environment: payload.env,
		role: payload.role,
	}
	if (typeof payload.second_factor === 'string') {
		claims.secondFactor = payload.second_factor as SecondFactor
	}
	if (typeof payload.entry === 'object' && payload.entry !== null) {
		claims.entry = payload.entry as { id: string; contentType: string | null }
	}
	return claims
}

// Verifies a context token a plugin's frame handed its backend: signed by
// Content (its JWKS at /.well-known/plugin-jwks.json), for this plugin, not
// expired. Throws when it isn't.
export const verifyContextToken = async (
	token: string,
	{ pluginId, origin = CONTENT_ORIGIN }: { pluginId: string; origin?: string },
): Promise<ContextTokenClaims> => {
	const header = decodeProtectedHeader(token)
	if (header.alg !== 'ES256' && header.alg !== 'ML-DSA-65') {
		throw new Error(`Unsupported plugin token algorithm "${header.alg}"`)
	}
	const payload = await VERIFIERS[header.alg].verify(token, {
		pluginId,
		origin,
	})
	return toClaims(pluginId, payload)
}
