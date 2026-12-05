// OAuth 2.1 for MCP clients (decision 0014), with Cloudflare's provider for Workers: this Worker
// is both the authorization server and its one protected resource, the MCP endpoint (`/mcp`).
//
//   GET  /.well-known/oauth-protected-resource/mcp   RFC 9728: the resource, and who issues for it
//   GET  /.well-known/oauth-authorization-server     RFC 8414: the endpoints below
//   POST /oauth/register                             RFC 7591 dynamic client registration
//   GET  /authorize, POST /authorize                 signing in with a code, then Allow or Deny
//   POST /oauth/token                                codes and refresh tokens (PKCE S256 only),
//                                                    and RFC 7009 revocation
//
// A client may also name itself by a Client ID Metadata Document (an https client_id), which
// MCP prefers to registration. The provider keeps clients, grants and tokens in KV, as hashes;
// who is connected is also kept in D1 (src/oauth/connections.ts), which every request checks.
//
// The issuer is the address the request came to (usualoffice.com, the workers.dev address, a
// preview, localhost): a token works only where it was issued.

import { OAuthAuthorizationServer, OAuthResourceServer } from '@cloudflare/workers-oauth-provider';

import type { Env } from '../env.ts';
import {
  type Actor,
  actorOfConnection,
  actorOfLink,
  actorOfToken,
  isAgentToken,
  isLinkToken,
} from '../mcp/actor.ts';
import { mcp, SCOPE } from '../mcp/handler.ts';

/** The path of the MCP endpoint, and the resource tokens are for. */
export const MCP_PATH = '/mcp';

/** What the provider keeps with a grant and gives back with each of its tokens. */
export type GrantProps = { connection: string };

type Servers = {
  authorization: OAuthAuthorizationServer<Env>;
  resource: OAuthResourceServer<Env, Actor>;
};

const servers = new Map<string, Servers>();

export function serversFor(origin: string): Servers {
  const known = servers.get(origin);
  if (known !== undefined) return known;
  const resourceUrl = `${origin}${MCP_PATH}`;
  const authorization = new OAuthAuthorizationServer<Env>({
    issuer: origin,
    resources: [resourceUrl],
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    scopesSupported: [SCOPE, 'offline_access'],
    clientIdMetadataDocumentEnabled: true,
  });
  const resource = new OAuthResourceServer<Env, Actor>({
    resourceMetadata: {
      resource: resourceUrl,
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
      resource_name: 'Usual Office',
    },
    requiredScopes: [SCOPE],
    validateToken: (env) => async (forResource, token) => {
      const db = env.DB;
      if (db === undefined) return null;
      // An agent link (src/mcp/links.ts): recognised by its shape, checked in D1 alone.
      if (isLinkToken(token)) {
        const actor = await actorOfLink(db, token);
        return actor === undefined ? null : { props: actor, audience: forResource, scope: [SCOPE] };
      }
      // An agent token a person made (decision 0032): checked in D1 alone, as a link is.
      if (isAgentToken(token)) {
        const actor = await actorOfToken(db, token);
        return actor === undefined ? null : { props: actor, audience: forResource, scope: [SCOPE] };
      }
      // Before OAuth is set up (no KV), only agent links and tokens work.
      if (env.OAUTH_KV === undefined) return null;
      const valid = await authorization.validateToken(forResource, token, env);
      if (valid === null) return null;
      // Revoked in the person's list: refused at once, whatever KV still holds.
      const props = valid.props as GrantProps;
      const actor = await actorOfConnection(db, props.connection);
      if (actor === undefined) return null;
      return { ...valid, props: actor };
    },
    handler: { fetch: (request, env, ctx) => mcp(request, env, ctx) },
  });
  const made = { authorization, resource };
  servers.set(origin, made);
  return made;
}
