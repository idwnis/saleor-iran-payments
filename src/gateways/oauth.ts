/** Instalment services give a token for an hour in exchange for the shop's user name and password. */
import { asObject, type Fetch, postForm } from "./http.ts";

export function tokenStore(fetcher: Fetch) {
  const saved = new Map<string, { token: string; until: number }>();
  return {
    async get(url: string, codes: Record<string, string>, extra: Record<string, string> = {}) {
      const key = `${url} ${JSON.stringify(codes)}`;
      const old = saved.get(key);
      if (old && old.until > Date.now()) return old.token;
      const { username = "", password = "", clientId = "", clientSecret = "" } = codes;
      const answer = asObject(
        await postForm(
          fetcher,
          url,
          { grant_type: "password", username, password, ...extra },
          {
            headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}` },
            timeout: 4_000,
          },
        ),
      );
      if (typeof answer.access_token !== "string") return null;
      const seconds = Number(answer.expires_in) || 300;
      saved.set(key, { token: answer.access_token, until: Date.now() + (seconds - 60) * 1000 });
      return answer.access_token;
    },
    forget: () => saved.clear(),
  };
}
