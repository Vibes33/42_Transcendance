import type { PublicPlayer } from "@loltr/shared";
import { consume, createRedis, internal, publish, STREAMS, type EventMap } from "@loltr/shared/server";
import { createSocialApp, type Presence } from "./app";
import { createDb } from "./db";

const redis = createRedis();
const app = createSocialApp({
  db: createDb(),
  publish: (type, data) => publish(redis, STREAMS.social, type, data),
  players: (ids) => (ids.length ? internal<PublicPlayer[]>("profil", "/api/profil/internal/players", { body: { ids } }) : Promise.resolve([])),
  lookup: (q) => internal<PublicPlayer>("profil", `/api/profil/internal/lookup?q=${encodeURIComponent(q)}`).catch(() => null),
  // Présence tenue par le service temps réel dans Redis
  presence: async (ids) => {
    if (!ids.length) return {};
    const vals = await redis.mget(...ids.map((id) => "presence:" + id));
    return Object.fromEntries(ids.map((id, i) => [id, vals[i] ? (JSON.parse(vals[i]!) as Presence) : { state: "offline", note: "", lastSeen: null }]));
  }
});
app.listen({ port: 3000, hostname: "0.0.0.0" });
console.log("social prêt sur :3000");

// Compte supprimé : amitiés, demandes, blocages et groupe effacés. Parties lancées et défis
// terminés : notification dans le chat du groupe.
consume(createRedis(), {
  streams: [STREAMS.user, STREAMS.social, STREAMS.defi],
  group: "social",
  consumer: "social-1",
  handler: async (ev) => {
    if (ev.type === "user.deleted") await app.forget((ev.data as EventMap["user.deleted"]).userId);
    else if (ev.type === "group.game") {
      const d = ev.data as EventMap["group.game"];
      await app.systemMessage(d.groupId, "chat.game", { by: d.by, context: d.context, game: d.game });
    } else if (ev.type === "defi.completed") {
      const d = ev.data as EventMap["defi.completed"];
      const gid = d.kind === "guest" ? null : app.groupIdOf(d.userId);
      if (gid) await app.systemMessage(gid, "chat.defi", { by: d.userId });
    }
  }
}).catch((e) => console.error("consommateur social arrêté", e));
