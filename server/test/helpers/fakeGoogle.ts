import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type JWK, type CryptoKey } from 'jose';

/** 使用者在 Google 同意畫面之後，Google 會簽進 ID 權杖的身分。 */
export interface FakeIdentity {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
}

/** 各種「出錯」的 ID 權杖（用來驗證我們的驗證邏輯真的有擋）。 */
export interface TokenTamper {
  aud?: string;
  iss?: string;
  nonce?: string | null;
  /** 距離現在的秒數；負值＝已過期 */
  expiresIn?: number;
  /** 用另一把金鑰簽（簽章驗不過） */
  wrongKey?: boolean;
  /** 簽好後改動 payload（簽章與內容不符） */
  tamperPayload?: Record<string, unknown>;
  /** 不回 id_token */
  noIdToken?: boolean;
}

interface Pending {
  clientId: string;
  redirectUri: string;
  nonce: string | undefined;
  challenge: string;
  identity: FakeIdentity;
  tamper: TokenTamper;
}

const KID = 'fake-google-key-1';

/**
 * 本機假的 Google OIDC 提供者：discovery、JWKS、token 端點都是真的 HTTP 伺服器，
 * 所以我們的回呼程式碼（openid-client 驗簽、iss、aud、exp、nonce、PKCE）走真實路徑。
 */
export class FakeGoogle {
  readonly clientId = 'test-client-id.apps.googleusercontent.com';
  readonly clientSecret = 'test-client-secret';
  issuer = '';
  private server!: Server;
  private privateKey!: CryptoKey;
  private wrongKey!: CryptoKey;
  private publicJwk!: JWK;
  private codes = new Map<string, Pending>();
  /** 已兌換過的授權碼（重放時回 invalid_grant，如同真的 Google） */
  private used = new Set<string>();
  tokenRequests = 0;

  async start(): Promise<void> {
    const pair = await generateKeyPair('RS256', { extractable: true });
    this.privateKey = pair.privateKey;
    this.wrongKey = (await generateKeyPair('RS256')).privateKey;
    this.publicJwk = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: 'RS256', use: 'sig' };
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  /**
   * 模擬「使用者在 Google 按同意」：依 /auth/login 轉址的授權網址，產生授權碼，
   * 回傳瀏覽器之後會被導回的 /auth/callback 路徑與查詢字串。
   */
  authorize(
    authUrl: string | URL,
    identity: FakeIdentity,
    tamper: TokenTamper = {},
  ): { path: string; code: string; state: string } {
    const u = new URL(authUrl);
    const p = u.searchParams;
    const redirectUri = p.get('redirect_uri')!;
    const state = p.get('state')!;
    const code = randomBytes(16).toString('hex');
    this.codes.set(code, {
      clientId: p.get('client_id')!,
      redirectUri,
      nonce: p.get('nonce') ?? undefined,
      challenge: p.get('code_challenge') ?? '',
      identity,
      tamper,
    });
    const cb = new URL(redirectUri);
    const q = new URLSearchParams({ code, state, iss: this.issuer });
    return { path: `${cb.pathname}?${q.toString()}`, code, state };
  }

  private async readForm(req: IncomingMessage): Promise<URLSearchParams> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', this.issuer);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      if (url.pathname === '/.well-known/openid-configuration') {
        return json(200, {
          issuer: this.issuer,
          authorization_endpoint: `${this.issuer}/o/oauth2/v2/auth`,
          token_endpoint: `${this.issuer}/token`,
          jwks_uri: `${this.issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
          scopes_supported: ['openid', 'email', 'profile'],
        });
      }
      if (url.pathname === '/jwks') return json(200, { keys: [this.publicJwk] });
      if (url.pathname === '/token' && req.method === 'POST') {
        this.tokenRequests++;
        const f = await this.readForm(req);
        const code = f.get('code') ?? '';
        if (this.used.has(code)) return json(400, { error: 'invalid_grant' });
        const pending = this.codes.get(code);
        if (!pending) return json(400, { error: 'invalid_grant' });
        this.used.add(code);
        const verifier = f.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        const secretOk = f.get('client_secret') === this.clientSecret;
        if (
          f.get('grant_type') !== 'authorization_code' ||
          f.get('client_id') !== pending.clientId ||
          !secretOk ||
          f.get('redirect_uri') !== pending.redirectUri ||
          challenge !== pending.challenge
        ) {
          return json(400, { error: 'invalid_grant' });
        }
        const t = pending.tamper;
        const body: Record<string, unknown> = {
          access_token: randomBytes(16).toString('hex'),
          token_type: 'Bearer',
          expires_in: 3599,
          scope: 'openid https://www.googleapis.com/auth/userinfo.email',
        };
        if (!t.noIdToken) body.id_token = await this.signIdToken(pending);
        return json(200, body);
      }
      json(404, { error: 'not_found' });
    } catch (e) {
      json(500, { error: String(e) });
    }
  }

  private async signIdToken(p: Pending): Promise<string> {
    const t = p.tamper;
    const id = p.identity;
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = {
      email: id.email,
      email_verified: id.email_verified ?? true,
      name: id.name,
    };
    const nonce = t.nonce === undefined ? p.nonce : t.nonce;
    if (nonce !== null && nonce !== undefined) claims.nonce = nonce;
    const jwt = new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: KID })
      .setIssuer(t.iss ?? this.issuer)
      .setAudience(t.aud ?? p.clientId)
      .setSubject(id.sub)
      .setIssuedAt(now - (t.expiresIn !== undefined && t.expiresIn < 0 ? 7200 : 0))
      .setExpirationTime(now + (t.expiresIn ?? 3600));
    const token = await jwt.sign(t.wrongKey ? this.wrongKey : this.privateKey);
    if (!t.tamperPayload) return token;
    const [h, pl, s] = token.split('.') as [string, string, string];
    const payload = {
      ...JSON.parse(Buffer.from(pl, 'base64url').toString('utf8')),
      ...t.tamperPayload,
    };
    return `${h}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${s}`;
  }
}
