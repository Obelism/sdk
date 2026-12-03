import {
	base64url,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWSHeaderParameters,
} from 'jose'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { EMPTY } from '@noble/post-quantum/utils.js'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
	ContextTokenError,
	PLUGIN_TOKEN_TYPE,
	verifyContextToken,
} from './server'

type Claims = Record<string, unknown>

const baseClaims = (origin: string, audience = 'brand-colour'): Claims => ({
	org: 'org_1',
	space: 'space_1',
	env: 'develop',
	role: 'editor',
	iss: origin,
	aud: audience,
	sub: 'user_1',
	exp: Math.floor(Date.now() / 1000) + 300,
})

const omit = (claims: Claims, ...keys: string[]): Claims =>
	Object.fromEntries(
		Object.entries(claims).filter(([key]) => !keys.includes(key)),
	)

const expectedClaims = () => ({
	pluginId: 'brand-colour',
	userId: 'user_1',
	organizationId: 'org_1',
	spaceId: 'space_1',
	environment: 'develop',
	role: 'editor',
})

const verifyAt = (origin: string) => (token: string) =>
	verifyContextToken(token, { pluginId: 'brand-colour', origin })

const stubFetch = (keys: unknown[]) => {
	const fetchMock = vi.fn(async () => Response.json({ keys }))
	vi.stubGlobal('fetch', fetchMock)
	return fetchMock
}

const joseSigner = async (alg: 'ES256' | 'ML-DSA-65') => {
	const { publicKey, privateKey } = await generateKeyPair(alg)
	const publicJwk = {
		...(await exportJWK(publicKey)),
		kid: 'k1',
		alg,
		use: 'sig',
	}
	const sign = (claims: Claims, header: JWSHeaderParameters = {}) =>
		new SignJWT(claims)
			.setProtectedHeader({ alg, kid: 'k1', typ: PLUGIN_TOKEN_TYPE, ...header })
			.sign(privateKey)
	return { publicJwk, sign }
}

const nobleKeypair = () => ml_dsa65.keygen()

const nobleJwk = (kid: string, publicKey: Uint8Array) => ({
	kty: 'AKP',
	alg: 'ML-DSA-65',
	pub: base64url.encode(publicKey),
	kid,
	use: 'sig',
})

const nobleSign = (
	secretKey: Uint8Array,
	claims: Claims,
	{
		kid = 'k1',
		header = {},
	}: { kid?: string; header?: Record<string, unknown> } = {},
) => {
	const protectedHeader = {
		alg: 'ML-DSA-65',
		kid,
		typ: PLUGIN_TOKEN_TYPE,
		...header,
	}
	const signingInput = `${base64url.encode(JSON.stringify(protectedHeader))}.${base64url.encode(JSON.stringify(claims))}`
	const signature = ml_dsa65.sign(
		new TextEncoder().encode(signingInput),
		secretKey,
		{ context: EMPTY },
	)
	return `${signingInput}.${base64url.encode(signature)}`
}

afterEach(() => {
	vi.unstubAllGlobals()
})

describe.each([
	['ES256', 'es'],
	['ML-DSA-65', 'ml'],
] as const)('verifyContextToken (%s)', (alg, label) => {
	it('reads a token Content signed for this plugin', async () => {
		const origin = `https://valid-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign(baseClaims(origin))
		expect(await verify(token)).toEqual(expectedClaims())
	})

	it('carries the entry and second factor', async () => {
		const origin = `https://extra-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign({
			...baseClaims(origin),
			entry: { id: 'entry_1', contentType: 'page' },
			second_factor: 'totp',
		})
		expect(await verify(token)).toEqual({
			...expectedClaims(),
			secondFactor: 'totp',
			entry: { id: 'entry_1', contentType: 'page' },
		})
	})

	it('leaves out an unknown second factor', async () => {
		const origin = `https://second-factor-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign({
			...baseClaims(origin),
			second_factor: 'something-else',
		})
		expect(await verify(token)).toEqual(expectedClaims())
	})

	it("refuses another plugin's token", async () => {
		const origin = `https://aud-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign(baseClaims(origin, 'other'))
		await expect(verify(token)).rejects.toBeInstanceOf(ContextTokenError)
	})

	it('refuses a token from another origin', async () => {
		const origin = `https://iss-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign(baseClaims('https://other.test'))
		await expect(verify(token)).rejects.toBeInstanceOf(ContextTokenError)
	})

	it('refuses an expired token', async () => {
		const origin = `https://expired-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign({
			...baseClaims(origin),
			exp: Math.floor(Date.now() / 1000) - 60,
		})
		await expect(verify(token)).rejects.toBeInstanceOf(ContextTokenError)
	})

	it('refuses a token not valid yet', async () => {
		const origin = `https://nbf-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign({
			...baseClaims(origin),
			nbf: Math.floor(Date.now() / 1000) + 300,
		})
		await expect(verify(token)).rejects.toBeInstanceOf(ContextTokenError)
	})

	it('refuses a token with a non-number nbf', async () => {
		const origin = `https://nbf-type-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign({ ...baseClaims(origin), nbf: 'soon' })
		await expect(verify(token)).rejects.toBeInstanceOf(ContextTokenError)
	})

	it('refuses a token without an expiry', async () => {
		const origin = `https://no-exp-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign(omit(baseClaims(origin), 'exp'))
		await expect(verify(token)).rejects.toBeInstanceOf(ContextTokenError)
	})

	it('refuses a token missing a required claim', async () => {
		const origin = `https://no-org-${label}.test`
		const verify = verifyAt(origin)
		const { publicJwk, sign } = await joseSigner(alg)
		stubFetch([publicJwk])
		const token = await sign(omit(baseClaims(origin), 'org'))
		await expect(verify(token)).rejects.toBeInstanceOf(ContextTokenError)
	})
})

describe('verifyContextToken (ML-DSA-65, noble-signed)', () => {
	it('reads a token signed with noble', async () => {
		const origin = 'https://noble-valid.test'
		const verify = verifyAt(origin)
		const { secretKey, publicKey } = nobleKeypair()
		stubFetch([nobleJwk('k1', publicKey)])
		const token = nobleSign(secretKey, baseClaims(origin))
		expect(await verify(token)).toEqual(expectedClaims())
	})

	it('refuses the wrong type', async () => {
		const origin = 'https://noble-typ.test'
		const verify = verifyAt(origin)
		const { secretKey, publicKey } = nobleKeypair()
		stubFetch([nobleJwk('k1', publicKey)])
		const token = nobleSign(secretKey, baseClaims(origin), {
			header: { typ: 'JWT' },
		})
		await expect(verify(token)).rejects.toThrow('wrong type')
	})

	it('refuses a crit header', async () => {
		const origin = 'https://noble-crit.test'
		const verify = verifyAt(origin)
		const { secretKey, publicKey } = nobleKeypair()
		stubFetch([nobleJwk('k1', publicKey)])
		const token = nobleSign(secretKey, baseClaims(origin), {
			header: { crit: ['exp'] },
		})
		await expect(verify(token)).rejects.toThrow('crit')
	})

	it('refuses a tampered payload', async () => {
		const origin = 'https://noble-tampered-payload.test'
		const verify = verifyAt(origin)
		const { secretKey, publicKey } = nobleKeypair()
		stubFetch([nobleJwk('k1', publicKey)])
		const token = nobleSign(secretKey, baseClaims(origin))
		const [headerPart, , signaturePart] = token.split('.')
		const tampered = [
			headerPart,
			base64url.encode(
				JSON.stringify({ ...baseClaims(origin), role: 'admin' }),
			),
			signaturePart,
		].join('.')
		await expect(verify(tampered)).rejects.toThrow('signature')
	})

	it('refuses a tampered signature', async () => {
		const origin = 'https://noble-tampered-signature.test'
		const verify = verifyAt(origin)
		const { secretKey, publicKey } = nobleKeypair()
		stubFetch([nobleJwk('k1', publicKey)])
		const token = nobleSign(secretKey, baseClaims(origin))
		const [headerPart, payloadPart, signaturePart] = token.split('.')
		const flipped = `${signaturePart![0] === 'A' ? 'B' : 'A'}${signaturePart!.slice(1)}`
		const tampered = [headerPart, payloadPart, flipped].join('.')
		await expect(verify(tampered)).rejects.toThrow('signature')
	})
})

describe('verifyContextToken (keys and algorithms)', () => {
	it('refetches once for an unknown kid, then fails', async () => {
		vi.useFakeTimers()
		try {
			const origin = 'https://unknown-kid.test'
			const verify = verifyAt(origin)
			const { secretKey } = nobleKeypair()
			const fetchMock = stubFetch([
				nobleJwk('other', ml_dsa65.keygen().publicKey),
			])
			const token = nobleSign(secretKey, baseClaims(origin), { kid: 'missing' })
			await expect(verify(token)).rejects.toThrow('Unknown plugin signing key')
			await expect(verify(token)).rejects.toThrow('Unknown plugin signing key')
			expect(fetchMock).toHaveBeenCalledTimes(1)
			vi.advanceTimersByTime(31_000)
			await expect(verify(token)).rejects.toThrow('Unknown plugin signing key')
			expect(fetchMock).toHaveBeenCalledTimes(2)
		} finally {
			vi.useRealTimers()
		}
	})

	it("refuses the ES256 key's kid on an ML-DSA token and vice versa", async () => {
		const origin = 'https://cross-kid.test'
		const verify = verifyAt(origin)
		const es = await joseSigner('ES256')
		const { secretKey, publicKey } = nobleKeypair()
		stubFetch([{ ...es.publicJwk, kid: 'es' }, nobleJwk('ml', publicKey)])
		const mlToken = nobleSign(secretKey, baseClaims(origin), { kid: 'es' })
		await expect(verify(mlToken)).rejects.toThrow('Unknown plugin signing key')
		const esToken = await es.sign(baseClaims(origin), { kid: 'ml' })
		await expect(verify(esToken)).rejects.toSatisfy(
			(error) =>
				error instanceof ContextTokenError && error.cause instanceof Error,
		)
	})

	it('verifies both kinds of token from one JWKS', async () => {
		const origin = 'https://both-kinds.test'
		const verify = verifyAt(origin)
		const es = await joseSigner('ES256')
		const { secretKey, publicKey } = nobleKeypair()
		stubFetch([es.publicJwk, nobleJwk('ml', publicKey)])
		const esToken = await es.sign(baseClaims(origin))
		const mlToken = nobleSign(secretKey, baseClaims(origin), { kid: 'ml' })
		expect(await verify(esToken)).toEqual(expectedClaims())
		expect(await verify(mlToken)).toEqual(expectedClaims())
	})

	it('refuses an unknown algorithm', async () => {
		const origin = 'https://unknown-alg.test'
		const verify = verifyAt(origin)
		const header = base64url.encode(
			JSON.stringify({ alg: 'RS256', kid: 'k1', typ: PLUGIN_TOKEN_TYPE }),
		)
		const payload = base64url.encode(JSON.stringify({}))
		const token = `${header}.${payload}.${base64url.encode(new Uint8Array(1))}`
		await expect(verify(token)).rejects.toThrow('Unsupported')
	})

	it('verifies with a stale key when the refetch fails', async () => {
		vi.useFakeTimers()
		try {
			const origin = 'https://stale-fallback.test'
			const verify = verifyAt(origin)
			const { secretKey, publicKey } = nobleKeypair()
			const token = nobleSign(secretKey, {
				...baseClaims(origin),
				exp: Math.floor(Date.now() / 1000) + 600,
			})
			const fetchMock = stubFetch([nobleJwk('k1', publicKey)])
			expect(await verify(token)).toEqual(expectedClaims())
			vi.advanceTimersByTime(5 * 60 * 1000 + 1000)
			fetchMock.mockRejectedValue(new Error('offline'))
			expect(await verify(token)).toEqual(expectedClaims())
		} finally {
			vi.useRealTimers()
		}
	})

	it('throws a ContextTokenError when the fetch fails with no cache', async () => {
		const origin = 'https://fetch-fail.test'
		const verify = verifyAt(origin)
		const { secretKey } = nobleKeypair()
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new TypeError('network down')
			}),
		)
		const token = nobleSign(secretKey, baseClaims(origin))
		await expect(verify(token)).rejects.toThrow('Could not fetch')
	})

	it('shares one fetch among concurrent verifies', async () => {
		const origin = 'https://concurrent.test'
		const verify = verifyAt(origin)
		const { secretKey, publicKey } = nobleKeypair()
		let resolveFetch!: (response: Response) => void
		const fetchMock = vi.fn(
			() =>
				new Promise<Response>((resolve) => {
					resolveFetch = resolve
				}),
		)
		vi.stubGlobal('fetch', fetchMock)
		const token = nobleSign(secretKey, baseClaims(origin))
		const first = verify(token)
		const second = verify(token)
		expect(fetchMock).toHaveBeenCalledTimes(1)
		resolveFetch(Response.json({ keys: [nobleJwk('k1', publicKey)] }))
		expect(await first).toEqual(expectedClaims())
		expect(await second).toEqual(expectedClaims())
		expect(fetchMock).toHaveBeenCalledTimes(1)
	})
})
