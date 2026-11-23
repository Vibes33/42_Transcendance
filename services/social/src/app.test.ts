import { describe, expect, test } from "bun:test";
import { createSocialApp } from "./app";
import { createDb } from "./db";

function setup() {
  const names: Record<string, string> = { u1: "Ryan", u2: "Lina", u3: "Noe", u4: "Tom", u5: "Sacha", u6: "Ines", u7: "Hugo" };
  const events: string[] = [];
  const app = createSocialApp({
    db: createDb(":memory:"),
    publish: async (type) => { events.push(type); },
    players: async (ids) => ids.map((id) => ({ userId: id, pseudo: names[id] ?? id, tag: "1000", chibi: "lux", skin: null })),
    lookup: async (q) => { const id = Object.keys(names).find((k) => names[k].toLowerCase() === q.toLowerCase()); return id ? { userId: id, pseudo: names[id], tag: "1000", chibi: "lux", skin: null } : null; },
    presence: async (ids) => Object.fromEntries(ids.map((id) => [id, { state: "online" as const, note: "En ligne", lastSeen: null }]))
  });
  const call = (path: string, user: string, init: RequestInit = {}) =>
    app.handle(new Request("http://localhost/api/social" + path, { ...init, headers: { "x-user-id": user, "x-user-kind": "user", "content-type": "application/json" } }));
  const post = (path: string, user: string, body: unknown) => call(path, user, { method: "POST", body: JSON.stringify(body) });
  return { app, call, post, events };
}

describe("social", () => {
  test("une demande d'ami doit être acceptée", async () => {
    const { call, post } = setup();
    expect((await post("/friends/request", "u1", { query: "Lina" })).status).toBe(200);
    expect((await (await call("/friends", "u1")).json()).friends.length).toBe(0);
    const inc = await (await call("/friends", "u2")).json();
    expect(inc.requests[0].direction).toBe("incoming");
    await post("/friends/accept", "u2", { userId: "u1" });
    expect((await (await call("/friends", "u1")).json()).friends[0].pseudo).toBe("Lina");
    expect((await post("/friends/request", "u1", { query: "Lina" })).status).toBe(409);
    expect((await post("/friends/request", "u1", { query: "Inconnu" })).status).toBe(404);
  });

  test("bloquer retire l'ami et empêche une nouvelle demande", async () => {
    const { call, post } = setup();
    await post("/friends/request", "u1", { query: "Lina" });
    await post("/friends/accept", "u2", { userId: "u1" });
    await post("/block", "u2", { userId: "u1" });
    expect((await (await call("/friends", "u1")).json()).friends.length).toBe(0);
    expect((await post("/friends/request", "u1", { query: "Lina" })).status).toBe(403);
  });

  test("groupe : invitations, 6 joueurs au plus, départ du chef", async () => {
    const { call, post } = setup();
    for (const [id, n] of [["u2", "Lina"], ["u3", "Noe"], ["u4", "Tom"], ["u5", "Sacha"], ["u6", "Ines"], ["u7", "Hugo"]]) {
      await post("/friends/request", "u1", { query: n });
      await post("/friends/accept", id, { userId: "u1" });
    }
    const g = await (await post("/group", "u1", {})).json();
    for (const id of ["u2", "u3", "u4", "u5", "u6"]) expect((await post("/group/invite", "u1", { userId: id })).status).toBe(200);
    expect((await post("/group/invite", "u1", { userId: "u7" })).status).toBe(409);
    await post("/group/accept", "u2", { groupId: g.id });
    const info = await (await call("/group", "u2")).json();
    expect(info.members.filter((m: any) => m.status === "member").length).toBe(2);
    await post("/group/leave", "u1", {});
    const after = await (await call("/group", "u2")).json();
    expect(after.leader).toBe("u2");
  });
});

describe("chat", () => {
  async function friends(post: any, a: string, b: string, bName: string) {
    await post("/friends/request", a, { query: bName });
    await post("/friends/accept", b, { userId: a });
  }

  test("messages privés entre amis : envoi, non-lus, lecture, et personne d'autre", async () => {
    const { call, post, events } = setup();
    await friends(post, "u1", "u2", "Lina");
    const c = "dm:u1:u2";
    const sent = await (await post("/chat/send", "u1", { c, text: "  salut !  " })).json();
    expect(sent.text).toBe("salut !");
    expect(events).toContain("chat.message");
    let list = await (await call("/chat", "u2")).json();
    expect(list[0]).toMatchObject({ id: c, kind: "dm", unread: 1 });
    expect(list[0].peer.pseudo).toBe("Ryan");
    await post("/chat/read", "u2", { c, upTo: sent.id });
    list = await (await call("/chat", "u2")).json();
    expect(list[0].unread).toBe(0);
    // Accusé de lecture côté auteur
    const thread = await (await call("/chat/thread?c=" + encodeURIComponent(c), "u1")).json();
    expect(thread.readBy.u2).toBe(sent.id);
    expect(thread.messages.map((m: any) => m.text)).toEqual(["salut !"]);
    // Un tiers ne lit ni n'écrit ; un non-ami ne peut pas écrire
    expect((await call("/chat/thread?c=" + encodeURIComponent(c), "u3")).status).toBe(404);
    expect((await post("/chat/send", "u1", { c: "dm:u1:u3", text: "hey" })).status).toBe(403);
    expect((await post("/chat/send", "u1", { c: "dm:u2:u1", text: "ordre faux" })).status).toBe(404);
  });

  test("bloqué : l'historique reste lisible, on ne peut plus écrire", async () => {
    const { call, post } = setup();
    await friends(post, "u1", "u2", "Lina");
    await post("/chat/send", "u1", { c: "dm:u1:u2", text: "coucou" });
    await post("/block", "u2", { userId: "u1" });
    expect((await post("/chat/send", "u1", { c: "dm:u1:u2", text: "encore" })).status).toBe(403);
    const thread = await (await call("/chat/thread?c=dm%3Au1%3Au2", "u2")).json();
    expect(thread.canWrite).toBe(false);
    expect(thread.messages.length).toBe(1);
  });

  test("invitation à jouer depuis le chat : groupe créé, carte « Rejoindre »", async () => {
    const { app, call, post } = setup();
    await friends(post, "u1", "u2", "Lina");
    const inv = await (await post("/chat/invite", "u1", { userId: "u2" })).json();
    expect(inv.kind).toBe("invite");
    const gid = inv.data.groupId;
    expect((await (await call("/friends", "u2")).json()).invites[0].groupId).toBe(gid);
    await post("/group/accept", "u2", { groupId: gid });
    // Chat du groupe : membres seulement, notifications de partie
    const g = "group:" + gid;
    expect((await post("/chat/send", "u2", { c: g, text: "on lance ?" })).status).toBe(200);
    expect((await post("/chat/send", "u3", { c: g, text: "intrus" })).status).toBe(404);
    await app.systemMessage(gid, "chat.game", { by: "u1", context: "classique", game: "meli" });
    const thread = await (await call("/chat/thread?c=" + encodeURIComponent(g), "u1")).json();
    expect(thread.messages.map((m: any) => m.kind)).toEqual(["text", "system"]);
    expect((await (await call("/chat", "u1")).json())[0]).toMatchObject({ id: g, kind: "group", unread: 2 });
    // Déjà dans le groupe : pas de seconde invitation
    expect((await post("/chat/invite", "u1", { userId: "u2" })).status).toBe(409);
  });
});

