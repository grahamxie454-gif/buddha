import { createRemoteJWKSet, jwtVerify } from 'jose';
import * as client from 'openid-client';

/** Google 的 OIDC 發行者；測試可換成本機假的提供者。 */
export const GOOGLE_ISSUER = 'https://accounts.google.com';

/** Google 回呼網址 = BASE_URL + /auth/callback（需與 Google Cloud 登記的完全相同）。 */
export function callbackUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/auth/callback`;
}

/** 通過 ID 權杖驗證後的身分（不含任何 Google 權杖）。 */
export interface OidcIdentity {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export interface OidcChecks {
  state: string;
  nonce: string;
  codeVerifier: string;
}

export interface OidcClient {
  /** 產生導向 Google 的授權網址（含 state、nonce、PKCE challenge）。 */
  authorizationUrl(p: { state: string; nonce: string; codeChallenge: string }): Promise<URL>;
  /**
   * 以回呼網址（含 code、state）換取權杖並驗證 ID 權杖：簽章、iss、aud、exp、nonce、state、PKCE。
   * 任一項不符即拋出 OidcError。
   */
  exchange(callback: URL, checks: OidcChecks): Promise<OidcIdentity>;
}

/** 驗證失敗；message 僅供伺服器日誌，不顯示給使用者。 */
export class OidcError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'OidcError';
  }
}

export interface OidcOptions {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  /** 預設 Google；非 https 僅供本機測試 */
  issuer?: string;
  /** 對 Google 的每個請求逾時（毫秒） */
  timeoutMs?: number;
}

export function createOidcClient(opts: OidcOptions): OidcClient {
  const issuer = new URL(opts.issuer ?? GOOGLE_ISSUER);
  const insecure = issuer.protocol === 'http:';
  const redirectUri = callbackUrl(opts.baseUrl);
  const timeout = Math.ceil((opts.timeoutMs ?? 10_000) / 1000);

  // 探索結果快取；失敗時不快取，下次再試（Google 暫時連不上不會讓站台永久壞掉）
  let configPromise: Promise<client.Configuration> | null = null;
  let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
  const getConfig = () => {
    configPromise ??= client
      .discovery(
        issuer,
        opts.clientId,
        { client_secret: opts.clientSecret },
        client.ClientSecretPost(opts.clientSecret),
        { timeout, ...(insecure ? { execute: [client.allowInsecureRequests] } : {}) },
      )
      .then((config) => {
        const meta = config.serverMetadata();
        if (!meta.jwks_uri) throw new Error('發行者沒有提供 jwks_uri');
        jwks = createRemoteJWKSet(new URL(meta.jwks_uri), { timeoutDuration: timeout * 1000 });
        return config;
      })
      .catch((err: unknown) => {
        configPromise = null;
        throw new OidcError('無法取得 Google 的 OIDC 設定', { cause: err });
      });
    return configPromise;
  };

  return {
    async authorizationUrl({ state, nonce, codeChallenge }) {
      const config = await getConfig();
      return client.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        scope: 'openid email profile',
        response_type: 'code',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
    },

    async exchange(callback, checks) {
      const config = await getConfig();
      let claims: client.IDToken | undefined;
      try {
        const tokens = await client.authorizationCodeGrant(config, callback, {
          pkceCodeVerifier: checks.codeVerifier,
          expectedState: checks.state,
          expectedNonce: checks.nonce,
          idTokenExpected: true,
        });
        claims = tokens.claims();
        // openid-client 對「直接從 token 端點取得」的 ID 權杖依 OIDC Core 3.1.3.7 不驗簽章
        // （靠 TLS 保證來源）。這裡仍依 JWKS 驗簽，並重驗 iss、aud、exp，不依賴傳輸層。
        if (!tokens.id_token || !jwks) throw new Error('回應中沒有 ID 權杖');
        await jwtVerify(tokens.id_token, jwks, {
          issuer: config.serverMetadata().issuer,
          audience: opts.clientId,
          algorithms: ['RS256'],
          requiredClaims: ['exp', 'iat', 'sub'],
        });
      } catch (err) {
        throw new OidcError('授權碼兌換或 ID 權杖驗證失敗', { cause: err });
      }
      if (!claims) throw new OidcError('回應中沒有 ID 權杖');
      const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
      return {
        sub: claims.sub,
        email: str(claims.email),
        // 只認布林 true；缺少、字串或其他值一律視為未驗證
        emailVerified: claims.email_verified === true,
        name: str(claims.name),
      };
    },
  };
}

/** 產生 PKCE 的 code_verifier 與其 S256 challenge。 */
export async function newPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = client.randomPKCECodeVerifier();
  return { verifier, challenge: await client.calculatePKCECodeChallenge(verifier) };
}
