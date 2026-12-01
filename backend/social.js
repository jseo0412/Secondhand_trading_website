import { createHash } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';

const options = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
  },
  kakao: {
    authorize: 'https://kauth.kakao.com/oauth/authorize',
    token: 'https://kauth.kakao.com/oauth/token',
    profile: 'https://kapi.kakao.com/v2/user/me',
  },
  naver: {
    authorize: 'https://nid.naver.com/oauth2.0/authorize',
    token: 'https://nid.naver.com/oauth2.0/token',
    profile: 'https://openapi.naver.com/v1/nid/me',
  },
};

async function requestJson(url, init) {
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Provider request failed');
  return JSON.parse(await response.text(), (key, value, context) => {
    if (key === 'id' && typeof value === 'number' && /^\d+$/.test(context?.source ?? '')) {
      return context.source;
    }
    return value;
  });
}

export function configureProviders(env, origin) {
  const providers = {};
  for (const [name, endpoints] of Object.entries(options)) {
    const prefix = name.toUpperCase();
    const clientId = env[prefix + '_CLIENT_ID'];
    const clientSecret = env[prefix + '_CLIENT_SECRET'];
    if (!clientId || !clientSecret) continue;
    const callback = origin + '/api/auth/social/' + name + '/callback';
    const google = name === 'google' ? new OAuth2Client(clientId) : null;

    providers[name] = {
      authorize(state, verifier) {
        const url = new URL(endpoints.authorize);
        url.search = new URLSearchParams({
          client_id: clientId, redirect_uri: callback, response_type: 'code', state,
        }).toString();
        if (google) {
          url.searchParams.set('scope', 'openid profile');
          url.searchParams.set('code_challenge_method', 'S256');
          url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
        }
        return url.toString();
      },
      async profile(code, state, verifier) {
        const body = new URLSearchParams({
          grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret,
          code, redirect_uri: callback,
        });
        if (name === 'naver') body.set('state', state);
        if (google) body.set('code_verifier', verifier);
        const tokens = await requestJson(endpoints.token, { method: 'POST', body });
        let profile;
        if (google) {
          if (!tokens.id_token) throw new Error('Missing Google ID token');
          const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
          const payload = ticket.getPayload();
          profile = { id: payload?.sub, nickname: payload?.name };
        } else {
          if (!tokens.access_token) throw new Error('Missing access token');
          const payload = await requestJson(endpoints.profile, {
            headers: { Authorization: 'Bearer ' + tokens.access_token },
          });
          profile = name === 'kakao'
            ? { id: payload.id, nickname: payload.kakao_account?.profile?.nickname }
            : payload.response;
        }
        if (typeof profile?.id !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(profile.id)) {
          throw new Error('Missing provider user ID');
        }
        return profile;
      },
    };
  }
  return providers;
}
