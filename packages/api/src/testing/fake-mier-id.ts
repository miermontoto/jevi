// mier id falso para los tests: un emisor oidc de juguete en 127.0.0.1 (discovery, jwks y token por http, id_token
// firmado con jose, pkce s256 y codes de un uso) y un fetch que solo deja salir hacia él. login() hace de la pantalla
// de mier id: lee la url de autorización y devuelve la vuelta al callback con su code
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const ALG = 'ES256';
const KID = 'k1';
const LOOPBACK = '127.0.0.1';
const ID_TOKEN_TTL = '5m';
const EXPIRED_AGO = '1h ago';
const CODE_BYTES = 16;

export interface FakeMierIdLogin {
  sub: string;
  // segundos unix; sin él, el id_token no trae auth_time
  authTime?: number;
  email?: string;
  // un id_token ya caducado (jose lo rechaza con sus claims dentro del error)
  expired?: boolean;
}

interface PendingCode extends FakeMierIdLogin {
  nonce: string;
  challenge: string;
}

const body = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk)).on('end', () => resolve(Buffer.concat(chunks).toString()));
  });

export async function startFakeMierId(clientId: string) {
  const { privateKey, publicKey } = await generateKeyPair(ALG);
  const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: KID, alg: ALG, use: 'sig' }] };
  const codes = new Map<string, PendingCode>();
  let issuer = '';

  const sign = ({ sub, nonce, authTime, email, expired }: PendingCode) =>
    new SignJWT({ nonce, ...(authTime === undefined ? {} : { auth_time: authTime }), ...(email === undefined ? {} : { email }) })
      .setProtectedHeader({ alg: ALG, kid: KID })
      .setIssuer(issuer)
      .setAudience(clientId)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime(expired ? EXPIRED_AGO : ID_TOKEN_TTL)
      .sign(privateKey);

  const server = createServer(async (req, res) => {
    const json = (status: number, data: object) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    if (req.url === '/.well-known/openid-configuration') return json(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` });
    if (req.url === '/jwks') return json(200, jwks);
    if (req.url === '/token' && req.method === 'POST') {
      const form = new URLSearchParams(await body(req));
      const pending = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      const verified = pending && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === pending.challenge;
      return verified ? json(200, { access_token: 'at', token_type: 'Bearer', id_token: await sign(pending) }) : json(400, { error: 'invalid_grant' });
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
  issuer = `http://${LOOPBACK}:${(server.address() as { port: number }).port}`;

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== issuer) throw new Error(`red bloqueada en los tests: ${url.origin}`);
    return realFetch(input, init);
  };

  return {
    issuer,
    /** el login en mier id de la url de autorización: el path del callback con su code y el state */
    login(authorizeUrl: string, who: FakeMierIdLogin): string {
      const params = new URL(authorizeUrl).searchParams;
      const code = randomBytes(CODE_BYTES).toString('hex');
      codes.set(code, { ...who, nonce: params.get('nonce') ?? '', challenge: params.get('code_challenge') ?? '' });
      const back = new URL(params.get('redirect_uri') ?? '');
      return `${back.pathname}?${new URLSearchParams({ code, state: params.get('state') ?? '' })}`;
    },
    close() {
      globalThis.fetch = realFetch;
      server.closeAllConnections();
      server.close();
    },
  };
}
