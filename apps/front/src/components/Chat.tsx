import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ChatConversation, ChatMessage, ChatThread, FriendEntry, GameKey, PublicPlayer } from "@loltr/shared";
import { get, post } from "../api/client";
import { keys, queryClient, useChat, useFriends } from "../api/queries";
import { fmt, useT } from "../i18n";
import { avatarOf } from "../lib/chibi";
import { CARD_BY_KEY } from "../lib/games";
import { tierLabel } from "../lib/ranks";
import { useMe } from "../state/app";
import { sendTyping, useLive } from "../state/live";
import { useUi } from "../state/ui";
import { Back, Check, UserIcon } from "./icons";
import { Btn, Dialog } from "./ui";

// Chat : messages privés entre amis et chat du groupe, dans le tiroir d'amis. Les messages arrivent
// en direct (service temps réel) ; l'historique est gardé par le service social.

const DOT: Record<string, string> = { online: "var(--ok)", game: "var(--warn)", away: "var(--warn)" };
const TYPING_EVERY = 2500;

/** Heure d'un message : « 21:42 », « hier », ou la date. */
function when(at: number, t: ReturnType<typeof useT>) {
  const d = new Date(at);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  return d.toDateString() === y.toDateString() ? t("hier") : d.toLocaleDateString([], { day: "numeric", month: "short" });
}

/** Texte d'une notification de partie (messages du site). */
function useSystemText() {
  const t = useT();
  return (m: ChatMessage, name: (id: string) => string) => {
    const p = (m.data ?? {}) as { by?: string; context?: string; game?: GameKey | null };
    const who = name(p.by ?? "");
    if (m.text === "chat.defi") return t("{name} a terminé le défi du jour", { name: who });
    if (m.text === "chat.game")
      return p.context === "defi" || !p.game ? t("{name} a lancé le défi du jour en groupe", { name: who }) : t("{name} a lancé une partie de {game}", { name: who, game: t(CARD_BY_KEY[p.game]?.name ?? p.game) });
    return m.text;
  };
}

/** Aperçu du dernier message d'une conversation, dans la liste. */
function usePreview() {
  const t = useT();
  const sys = useSystemText();
  const myId = useMe().profile?.userId;
  return (m: ChatMessage | null, names: (id: string) => string) => {
    if (!m) return t("Pas encore de message");
    if (m.kind === "system") return sys(m, names);
    const text = m.kind === "invite" ? t("Invitation à jouer") : m.text;
    return m.from === myId ? t("Toi : {text}", { text }) : text;
  };
}

/** « X écrit… » si quelqu'un écrit dans cette conversation (l'indicateur expire tout seul). */
function useTyping(convo: string) {
  const entry = useLive((s) => s.typing[convo]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!entry) return;
    const left = entry.until - Date.now();
    if (left <= 0) return;
    const id = setTimeout(() => tick((n) => n + 1), left + 50);
    return () => clearTimeout(id);
  }, [entry?.until]);
  return entry && entry.until > Date.now() ? entry.from : null;
}

// --- Liste des conversations ------------------------------------------------------------

export function ChatList() {
  const t = useT();
  const me = useMe();
  const ui = useUi();
  const chat = useChat(me.isUser);
  const preview = usePreview();
  const list = chat.data ?? [];
  const groupNames = (id: string) => me.group?.members.find((m) => m.userId === id)?.pseudo ?? t("Un joueur");

  if (chat.isLoading) return <span className="text-sm text-mut">{t("Chargement…")}</span>;
  return (
    <div className="flex flex-col gap-1.5">
      {list.length === 0 && <p className="m-0 text-sm leading-normal text-mut">{t("Pas encore de conversation. Écris à un ami depuis l’onglet Amis, ou rejoins un groupe pour discuter avec lui.")}</p>}
      {list.map((c) => (
        <ConvoRow key={c.id} c={c} onOpen={() => ui.openChat(c.id)} preview={preview(c.last, c.kind === "group" ? groupNames : () => c.peer?.pseudo ?? "")} />
      ))}
    </div>
  );
}

function ConvoRow({ c, onOpen, preview }: { c: ChatConversation; onOpen: () => void; preview: string }) {
  const t = useT();
  const me = useMe();
  const presence = useLive((s) => (c.peer ? s.presence[c.peer.userId] : undefined));
  const typing = useTyping(c.id);
  const group = c.kind === "group";
  const title = group ? t("Chat du groupe · {n}", { n: me.group?.members.filter((m) => m.status === "member").length ?? 0 }) : (c.peer?.pseudo ?? "…");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex items-center gap-3 py-[7px] pr-2.5 pl-1.5 border-0 cut-sm cursor-pointer text-left text-ink"
      style={{ background: c.unread ? "color-mix(in srgb, var(--acc) 12%, var(--surf2))" : group ? "var(--surf2)" : "transparent" }}
    >
      <span className="relative basis-[42px] shrink-0 h-[42px]">
        <span className="flex items-center justify-center w-full h-full overflow-hidden bg-surf2 cut-sm text-mut">
          {group ? <span className="font-d font-bold text-lg">{me.group?.members.length ?? ""}</span> : <img src={avatarOf(c.peer)} alt="" className="block w-full h-full object-cover" />}
        </span>
        {!group && <span aria-hidden="true" className="absolute -right-[3px] -bottom-[3px] w-3 h-3 box-border rounded-full border-2 border-surf" style={{ background: DOT[presence?.state ?? ""] ?? "var(--line)" }} />}
      </span>
      <span className="flex-auto min-w-0 flex flex-col gap-px">
        <span className="font-bold text-[15px] truncate">{title}</span>
        <span className="text-[12.5px] truncate" style={{ color: typing ? "var(--acc)" : "var(--mut)" }}>
          {typing ? t("écrit…") : preview}
        </span>
      </span>
      <span className="flex flex-col items-end gap-1 shrink-0">
        {c.last && <span className="text-[11.5px] text-mut">{when(c.last.at, t)}</span>}
        {c.unread > 0 && (
          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-acc text-on-acc text-[11.5px] font-bold flex items-center justify-center" aria-label={t("{n} messages non lus", { n: c.unread })}>
            {c.unread}
          </span>
        )}
      </span>
    </button>
  );
}

// --- Conversation ouverte ---------------------------------------------------------------

export function ChatThreadView({ convo, onReport }: { convo: string; onReport: (f: FriendEntry) => void }) {
  const t = useT();
  const me = useMe();
  const ui = useUi();
  const myId = me.profile?.userId ?? "";
  const friends = useFriends(me.isUser);
  const q = useQuery({ queryKey: keys.thread(convo), queryFn: () => get<ChatThread>(`/api/social/chat/thread?c=${encodeURIComponent(convo)}`) });
  const [older, setOlder] = useState<ChatMessage[]>([]);
  const [more, setMore] = useState<boolean | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [card, setCard] = useState<PublicPlayer | null>(null);
  const [menu, setMenu] = useState(false);
  const lastTyping = useRef(0);
  const list = useRef<HTMLOListElement>(null);
  const sys = useSystemText();
  const typing = useTyping(convo);
  const presence = useLive((s) => s.presence);

  const group = convo.startsWith("group:");
  const thread = q.data;
  const messages = [...older, ...(thread?.messages ?? [])];
  const players = Object.fromEntries((thread?.players ?? []).map((p) => [p.userId, p]));
  const peerId = group ? null : convo.slice(3).split(":").find((id) => id !== myId) ?? null;
  const peer = peerId ? (players[peerId] ?? null) : null;
  const friend = peerId ? friends.data?.friends.find((f) => f.userId === peerId) : undefined;
  const name = (id: string) => (id === myId ? me.pseudo : players[id]?.pseudo) ?? t("Un joueur");
  const last = thread?.messages[thread.messages.length - 1];

  // Conversation lue : non-lus remis à zéro, « Vu » chez l'autre
  useEffect(() => {
    if (!last) return;
    post("/api/social/chat/read", { c: convo, upTo: last.id })
      .then(() => queryClient.invalidateQueries({ queryKey: keys.chat }))
      .catch(() => {});
  }, [convo, last?.id]);

  // Le fil défile vers le dernier message (pas quand on charge les messages précédents)
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last?.id, typing]);

  const loadOlder = async () => {
    const first = messages[0];
    if (!first) return;
    const r = await get<ChatThread>(`/api/social/chat/thread?c=${encodeURIComponent(convo)}&before=${first.id}`).catch(() => null);
    if (!r) return;
    setOlder((o) => [...r.messages, ...o]);
    setMore(r.more);
  };

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setText("");
    setError(null);
    try {
      await post("/api/social/chat/send", { c: convo, text: body });
      await queryClient.invalidateQueries({ queryKey: keys.thread(convo) });
    } catch (e) {
      setText(body);
      setError((e as Error).message);
    }
  };

  const invite = async () => {
    if (!peerId) return;
    setError(null);
    try {
      await post("/api/social/chat/invite", { userId: peerId });
      await Promise.all([keys.thread(convo), keys.group].map((k) => queryClient.invalidateQueries({ queryKey: k })));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const onType = (v: string) => {
    setText(v);
    if (v && Date.now() - lastTyping.current > TYPING_EVERY) {
      lastTyping.current = Date.now();
      sendTyping(convo);
    }
  };

  // « Vu » sous mon dernier message, s'il a été lu par l'ami (conversation privée)
  const myLast = [...messages].reverse().find((m) => m.from === myId);
  const seen = !!myLast && !!peerId && (thread?.readBy[peerId] ?? 0) >= myLast.id;
  const hasMore = more ?? thread?.more ?? false;
  const peerState = peerId ? (presence[peerId]?.state ?? friend?.presence ?? "offline") : null;

  return (
    <div className="flex flex-col flex-auto min-h-0">
      <div className="flex items-center gap-2.5 px-[18px] py-3 border-b border-line">
        <button type="button" onClick={() => ui.openChat(null)} aria-label={t("Retour aux conversations")} className="w-9 h-9 flex items-center justify-center p-0 border-0 bg-surf2 text-ink cut-sm cursor-pointer">
          <Back />
        </button>
        {group ? (
          <span className="flex-auto min-w-0 flex flex-col">
            <span className="font-d font-bold text-lg uppercase truncate">{t("Chat du groupe")}</span>
            <span className="text-[12.5px] text-mut truncate">{(me.group?.members ?? []).filter((m) => m.status === "member").map((m) => m.pseudo).join(", ")}</span>
          </span>
        ) : (
          <>
            <span className="relative basis-10 shrink-0 h-10">
              <span className="block w-full h-full overflow-hidden bg-surf2 cut-sm">
                <img src={avatarOf(peer)} alt="" className="block w-full h-full object-cover" />
              </span>
              <span aria-hidden="true" className="absolute -right-[3px] -bottom-[3px] w-3 h-3 box-border rounded-full border-2 border-surf" style={{ background: DOT[peerState ?? ""] ?? "var(--line)" }} />
            </span>
            <span className="flex-auto min-w-0 flex flex-col">
              <span className="font-bold text-[15.5px] truncate">
                {peer?.pseudo ?? "…"} <span className="text-[12.5px] text-mut font-semibold">#{peer?.tag}</span>
              </span>
              <span className="text-[12.5px]" style={{ color: peerState === "online" ? "var(--ok)" : "var(--mut)" }}>
                {peerState === "online" ? t("En ligne") : peerState === "game" ? t("En partie") : peerState === "away" ? t("Absent") : t("Hors ligne")}
              </span>
            </span>
            <button type="button" onClick={() => peer && setCard(peer)} aria-label={t("Voir le profil de {name}", { name: peer?.pseudo ?? "" })} className="w-9 h-9 flex items-center justify-center p-0 border-0 bg-surf2 text-ink cut-sm cursor-pointer">
              <UserIcon size={17} />
            </button>
            {friend && (
              <button type="button" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label={t("Actions pour {name}", { name: friend.pseudo })} className="w-9 h-9 border-0 bg-surf2 text-mut cut-sm cursor-pointer font-bold text-lg leading-none">
                ⋯
              </button>
            )}
          </>
        )}
      </div>
      {menu && friend && (
        <div className="flex flex-wrap gap-1.5 px-[18px] py-2 border-b border-line">
          <button
            type="button"
            className="h-8 px-3 border-0 bg-surf2 text-ink cut-sm cursor-pointer text-[12.5px] font-bold"
            onClick={async () => {
              setMenu(false);
              await post("/api/social/block", { userId: friend.userId }).catch(() => {});
              await Promise.all([keys.friends, keys.chat, keys.thread(convo)].map((k) => queryClient.invalidateQueries({ queryKey: k })));
            }}
          >
            {t("Bloquer")}
          </button>
          <button type="button" className="h-8 px-3 border-0 cut-sm cursor-pointer text-[12.5px] font-bold text-ink" style={{ background: "color-mix(in srgb, var(--danger) 18%, var(--surf2))" }} onClick={() => (setMenu(false), onReport(friend))}>
            {t("Signaler")}
          </button>
        </div>
      )}

      <ol ref={list} aria-live="polite" aria-label={t("Messages")} className="flex-auto min-h-0 overflow-y-auto scroll flex flex-col gap-1.5 m-0 px-[18px] py-3 list-none">
        {hasMore && (
          <li className="self-center">
            <button type="button" onClick={loadOlder} className="h-8 px-3 border-0 bg-surf2 text-mut cut-sm cursor-pointer text-[12.5px] font-bold">
              {t("Messages précédents")}
            </button>
          </li>
        )}
        {q.isLoading && <li className="text-sm text-mut">{t("Chargement…")}</li>}
        {thread && messages.length === 0 && <li className="self-center text-sm text-mut text-center py-6">{group ? t("Lance la discussion avec ton groupe.") : t("Dis bonjour à {name} !", { name: peer?.pseudo ?? "" })}</li>}
        {messages.map((m, i) => {
          const mine = m.from === myId;
          const prev = messages[i - 1];
          const showName = group && !mine && m.kind !== "system" && prev?.from !== m.from;
          if (m.kind === "system")
            return (
              <li key={m.id} className="self-center max-w-[92%] px-3 py-1.5 bg-surf2 cut-sm text-[12.5px] text-mut text-center">
                {sys(m, name)} · {when(m.at, t)}
              </li>
            );
          return (
            <li key={m.id} className={`flex flex-col gap-0.5 max-w-[82%] ${mine ? "self-end items-end" : "self-start items-start"}`}>
              {showName && <span className="text-[12px] font-bold text-mut px-1">{name(m.from ?? "")}</span>}
              {m.kind === "invite" ? (
                <InviteCard m={m} mine={mine} from={name(m.from ?? "")} />
              ) : (
                <span className="px-3 py-2 cut-sm text-[14px] leading-snug whitespace-pre-wrap break-words" style={{ background: mine ? "color-mix(in srgb, var(--acc) 22%, var(--surf2))" : "var(--surf2)" }} title={when(m.at, t)}>
                  {m.text}
                </span>
              )}
              {m.id === myLast?.id && seen && (
                <span className="flex items-center gap-1 text-[11.5px] text-mut px-1">
                  <Check size={12} w={3} /> {t("Vu")}
                </span>
              )}
            </li>
          );
        })}
        {typing && typing !== myId && (
          <li className="self-start flex items-center gap-1.5 text-[12.5px] text-mut px-1">
            <span aria-hidden="true" className="flex gap-[3px]">
              {[0, 1, 2].map((k) => (
                <span key={k} className="typing-dot w-[5px] h-[5px] rounded-full bg-mut" style={{ animationDelay: k * 0.15 + "s" }} />
              ))}
            </span>
            {t("{name} écrit…", { name: name(typing) })}
          </li>
        )}
      </ol>

      <div className="flex flex-col gap-1.5 px-[18px] pt-3 pb-[18px] border-t border-line">
        {thread && !thread.canWrite ? (
          <span className="text-[13px] text-mut">{t("Vous n’êtes plus amis : tu peux relire la conversation, mais plus y écrire.")}</span>
        ) : (
          <div className="flex gap-2">
            {!group && (
              <button type="button" onClick={invite} title={t("Inviter à jouer")} aria-label={t("Inviter {name} à jouer", { name: peer?.pseudo ?? "" })} className="shrink-0 w-[46px] h-[46px] flex items-center justify-center p-0 border-0 bg-surf2 text-acc cut-sm cursor-pointer">
                <GamepadIcon />
              </button>
            )}
            <div className="fr-in flex-auto p-[1.5px] bg-line cut-sm">
              <input
                type="text"
                value={text}
                onChange={(e) => onType(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    send();
                  }
                }}
                maxLength={500}
                placeholder={t("Écris un message…")}
                aria-label={t("Message")}
                autoComplete="off"
                className="block w-full box-border h-[43px] px-3.5 border-0 outline-none bg-surf text-ink cut-sm font-b text-[14.5px]"
              />
            </div>
            <button type="button" onClick={send} className="shrink-0 h-[46px] px-[18px] border-0 bg-acc text-on-acc para cursor-pointer font-d font-bold text-sm tracking-[0.05em] uppercase">
              {t("Envoyer")}
            </button>
          </div>
        )}
        {error && (
          <span role="alert" className="text-[13px] font-semibold text-danger">
            {error}
          </span>
        )}
      </div>

      {card && <PlayerCard player={card} onClose={() => setCard(null)} />}
    </div>
  );
}

/** Carte d'invitation à jouer : l'ami rejoint le groupe de celui qui l'invite. */
function InviteCard({ m, mine, from }: { m: ChatMessage; mine: boolean; from: string }) {
  const t = useT();
  const me = useMe();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groupId = String(m.data?.groupId ?? "");
  const joined = me.group?.id === groupId && me.group.members.some((x) => x.userId === me.profile?.userId && x.status === "member");
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      await post("/api/social/group/accept", { groupId });
      await Promise.all([keys.group, keys.friends, keys.chat].map((k) => queryClient.invalidateQueries({ queryKey: k })));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex flex-col gap-2 w-[240px] max-w-full px-3 py-2.5 cut-sm" style={{ background: mine ? "color-mix(in srgb, var(--acc) 22%, var(--surf2))" : "var(--surf2)" }}>
      <span className="label !text-[11px]">{t("Invitation à jouer")}</span>
      <span className="font-bold text-[14px] leading-snug">{mine ? t("Tu as invité ton ami dans ton groupe.") : t("{name} t’invite dans son groupe pour jouer.", { name: from })}</span>
      {!mine &&
        (joined ? (
          <span className="flex items-center gap-1.5 text-[13px] font-bold text-ok">
            <Check size={13} w={3} /> {t("Tu as rejoint le groupe")}
          </span>
        ) : (
          <button type="button" disabled={busy} onClick={join} className="self-start h-9 px-4 border-0 bg-acc text-on-acc para cursor-pointer font-d font-bold text-[13px] tracking-[0.05em] uppercase">
            {t("Rejoindre")}
          </button>
        ))}
      {error && <span className="text-[12.5px] font-semibold text-danger">{error}</span>}
    </span>
  );
}

interface PlayerSummary {
  rank: { tier: string; division: number | null; position: number | null; total: number; points: number };
  streak: { current: number; best: number };
}

/** Profil d'un joueur ouvert depuis le chat : avatar, rang de la saison, série. */
function PlayerCard({ player, onClose }: { player: PublicPlayer; onClose: () => void }) {
  const t = useT();
  const q = useQuery({ queryKey: ["player-card", player.userId], queryFn: () => get<PlayerSummary>(`/api/classement/player/${player.userId}`) });
  const s = q.data;
  return (
    <Dialog labelledBy="titre-joueur" onClose={onClose} width={380} z={70}>
      <span className="block w-[120px] h-[120px] overflow-hidden bg-surf2 cut-md">
        <img src={avatarOf(player)} alt="" className="block w-full h-full object-cover" />
      </span>
      <h2 id="titre-joueur" className="m-0 font-d font-bold text-[26px] leading-none">
        {player.pseudo} <span className="text-base text-mut">#{player.tag}</span>
      </h2>
      {s ? (
        <div className="grid grid-cols-3 gap-2 w-full">
          {[
            [tierLabel(s.rank.tier, s.rank.division), t("Rang")],
            [s.rank.position ? "n° " + fmt(s.rank.position) : "—", t("Mondial")],
            [String(s.streak.current), t("Jours de série")]
          ].map(([v, l]) => (
            <span key={l} className="flex flex-col gap-0.5 py-2.5 bg-surf2 cut-sm">
              <span className="font-d font-bold text-[17px] text-acc">{v}</span>
              <span className="text-[12px] text-mut">{l}</span>
            </span>
          ))}
        </div>
      ) : (
        <span className="text-sm text-mut">{t("Chargement…")}</span>
      )}
      {s && <span className="text-[13px] text-mut">{t("{n} points cette saison", { n: fmt(s.rank.points) })}</span>}
      <Btn variant="soft" className="h-11 px-8 text-sm" onClick={onClose}>
        {t("Fermer")}
      </Btn>
    </Dialog>
  );
}

const GamepadIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 9h12a4 4 0 0 1 3.9 4.9l-.7 3A2.5 2.5 0 0 1 16.8 18l-2-2H9.2l-2 2a2.5 2.5 0 0 1-4.4-1.1l-.7-3A4 4 0 0 1 6 9zM8 11.5v3M6.5 13h3M15.5 12.5h.01M17.5 14.5h.01" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// --- Panneau de chat d'une partie de groupe ---------------------------------------------

/** Réactions en un clic : pendant un jeu chronométré, personne n'a le temps d'écrire. */
const REACTIONS = ["GG", "Bien joué", "Trop dur", "Allez !"];

/**
 * Chat du groupe sous le classement en direct d'une partie de groupe : replié par défaut (dernier
 * message et non-lus), déplié avec les messages, des réactions et un champ de texte. C'est le même
 * chat que celui du tiroir d'amis. Absent des jeux qui ont leur propre chat ou dont il fausserait la
 * partie (Fais-moi deviner, Codenames : ils n'affichent pas la colonne de droite).
 */
export function GroupChatPanel() {
  const t = useT();
  const me = useMe();
  const myId = me.profile?.userId ?? "";
  const convo = me.group ? "group:" + me.group.id : null;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const sys = useSystemText();
  const chat = useChat(me.isUser && !!convo);
  const q = useQuery({ queryKey: keys.thread(convo ?? ""), queryFn: () => get<ChatThread>(`/api/social/chat/thread?c=${encodeURIComponent(convo!)}`), enabled: !!convo });
  const unread = chat.data?.find((c) => c.id === convo)?.unread ?? 0;
  const messages = q.data?.messages ?? [];
  const last = messages[messages.length - 1];
  const name = (id: string) => (id === myId ? me.pseudo : me.group?.members.find((m) => m.userId === id)?.pseudo) ?? t("Un joueur");

  // Pas de notification pour ce chat tant qu'il est à l'écran
  useEffect(() => {
    useUi.setState({ inGameChat: convo });
    return () => useUi.setState({ inGameChat: null });
  }, [convo]);

  // Déplié : lu au fur et à mesure, et défilé vers le dernier message
  useEffect(() => {
    if (!open || !convo || !last) return;
    post("/api/social/chat/read", { c: convo, upTo: last.id })
      .then(() => queryClient.invalidateQueries({ queryKey: keys.chat }))
      .catch(() => {});
  }, [open, last?.id]);
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, last?.id]);

  if (!convo) return null;

  const send = async (body: string) => {
    const v = body.trim();
    if (!v) return;
    setText("");
    await post("/api/social/chat/send", { c: convo, text: v }).catch(() => setText(v));
    await queryClient.invalidateQueries({ queryKey: keys.thread(convo) });
  };

  const preview = last && last.kind !== "invite" ? (last.kind === "system" ? sys(last, name) : `${name(last.from ?? "")} : ${last.text}`) : null;

  return (
    <section aria-label={t("Chat du groupe")} className="flex flex-col bg-surf cut-sm border border-line" style={{ borderColor: open ? "var(--acc)" : undefined }}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-2.5 h-11 px-3 border-0 bg-transparent text-ink cursor-pointer text-left">
        <ChatIcon />
        <span className="flex-auto font-d font-bold text-[13px] uppercase tracking-[0.04em]">{t("Chat du groupe")}</span>
        {!open && unread > 0 && (
          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-acc text-on-acc text-[11.5px] font-bold flex items-center justify-center" aria-label={t("{n} messages non lus", { n: unread })}>
            {unread}
          </span>
        )}
        <span aria-hidden="true" className="text-mut text-xs" style={{ transform: open ? "rotate(180deg)" : "none" }}>
          ▲
        </span>
      </button>
      {!open && preview && <span className="px-3 pb-2.5 -mt-1 text-[12px] text-mut truncate">{preview}</span>}
      {open && (
        <>
          <ol ref={list} aria-live="polite" className="flex flex-col gap-1.5 m-0 px-3 py-2 list-none h-[170px] overflow-y-auto scroll border-t border-line">
            {messages.length === 0 && <li className="self-center text-[12.5px] text-mut text-center py-4">{t("Lance la discussion avec ton groupe.")}</li>}
            {messages.slice(-40).map((m, i, all) => {
              const mine = m.from === myId;
              if (m.kind === "system")
                return (
                  <li key={m.id} className="self-center text-[11.5px] text-mut text-center">
                    {sys(m, name)}
                  </li>
                );
              if (m.kind !== "text") return null;
              return (
                <li key={m.id} className={`flex flex-col max-w-[88%] ${mine ? "self-end items-end" : "self-start items-start"}`}>
                  {!mine && all[i - 1]?.from !== m.from && <span className="text-[11px] font-bold text-mut">{name(m.from ?? "")}</span>}
                  <span className="px-2.5 py-1.5 cut-sm text-[13px] leading-snug break-words" style={{ background: mine ? "color-mix(in srgb, var(--acc) 22%, var(--surf2))" : "var(--surf2)" }}>
                    {m.text}
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="flex flex-wrap gap-1.5 px-3 pt-1 pb-2">
            {REACTIONS.map((r) => (
              <button key={r} type="button" onClick={() => send(t(r))} className="h-8 px-2.5 border-0 bg-surf2 text-ink cut-sm cursor-pointer text-[12px] font-bold">
                {t(r)}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5 px-3 pb-3">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Les touches du chat ne doivent pas piloter le jeu
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  send(text);
                }
              }}
              maxLength={500}
              placeholder={t("Écris un message…")}
              aria-label={t("Message au groupe")}
              autoComplete="off"
              className="flex-auto min-w-0 h-10 px-3 border border-line outline-none bg-bg text-ink text-[13.5px] focus:border-acc"
            />
            <button type="button" onClick={() => send(text)} aria-label={t("Envoyer")} className="shrink-0 w-11 h-10 border-0 bg-acc text-on-acc para cursor-pointer font-d font-bold text-sm">
              ➤
            </button>
          </div>
        </>
      )}
    </section>
  );
}

const ChatIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" className="text-acc shrink-0">
    <path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
  </svg>
);

