'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COMPETITIONS = [
  'Campeonato Mineiro',
  'Brasileirão',
  'Copa do Brasil',
  'Libertadores',
  'Sul-Americana',
  'Supercopa do Brasil',
];
const GALO = 'Atlético-MG';
const RAPOSA = 'Cruzeiro';
// 10/01/2027 23:59 em America/Sao_Paulo (UTC-3)
const LONGTERM_DEADLINE = new Date('2027-01-11T02:59:59Z');

function emptyState() {
  return { users: [], sessions: [], groups: [], matches: [], predictions: [], longterm: {}, official: {}, imports: {} };
}
function normalize(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}
function canonicalTeam(name) {
  const n = normalize(name);
  if (['atletico-mg', 'atletico mg', 'atletico mineiro', 'clube atletico mineiro', 'ca mineiro', 'atletico-mineiro', 'galo'].includes(n)) return GALO;
  if (['cruzeiro', 'cruzeiro ec', 'cruzeiro esporte clube', 'raposa'].includes(n)) return RAPOSA;
  return String(name || '').trim();
}
function isClassic(m) {
  const h = canonicalTeam(m.home), a = canonicalTeam(m.away);
  return (h === GALO && a === RAPOSA) || (h === RAPOSA && a === GALO);
}
function scoreOne(pred, result) {
  if (!result) return 0;
  const [ph, pa] = pred, [rh, ra] = result;
  if (ph === rh && pa === ra) return 5;
  if (Math.sign(ph - pa) === Math.sign(rh - ra)) return 2;
  return 0;
}
function longtermPoints(pred, official) {
  if (!pred || !official) return 0;
  let pts = 0;
  for (const comp of COMPETITIONS) {
    const p = pred.champions && pred.champions[comp];
    const o = official.champions && official.champions[comp];
    if (p && o && normalize(p) === normalize(o)) pts += 10;
  }
  const pt = pred.table || [], ot = official.table || [];
  for (let i = 0; i < 20; i++) {
    if (pt[i] && ot[i] && normalize(pt[i]) === normalize(ot[i])) pts += 10;
  }
  return pts;
}
function computeRankings(state, groupId) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) return { general: [], exact: [] };
  const matches = state.matches.filter(m => m.groupId === groupId);
  const rows = group.memberIds.map(uid => {
    const user = state.users.find(u => u.id === uid);
    let points = 0, exact = 0;
    for (const m of matches) {
      if (!m.result) continue;
      const pred = state.predictions.find(p => p.groupId === groupId && p.matchId === m.id && p.userId === uid);
      if (!pred) continue;
      for (const s of pred.scores) {
        points += scoreOne(s, m.result);
        if (s[0] === m.result[0] && s[1] === m.result[1]) exact++;
      }
    }
    points += longtermPoints(state.longterm[`${groupId}:${uid}`], state.official[groupId]);
    return { userId: uid, name: user ? user.name : '?', points, exact };
  });
  const general = [...rows].sort((a, b) => b.points - a.points || b.exact - a.exact || a.name.localeCompare(b.name));
  const exact = [...rows].sort((a, b) => b.exact - a.exact || b.points - a.points || a.name.localeCompare(b.name));
  return { general, exact };
}

/* ---------- importação automática: GOAL API (goal-api.com) ---------- */
// A chave fica só no servidor, na variável de ambiente GOAL_API_KEY
// (painel do Render). Nunca vai para o frontend, logs ou arquivos.
const GOAL_API_BASE = 'https://api.goal-api.com/v1';
// Termos de busca de cada campeonato oficial na GOAL API.
const GOAL_LEAGUE_SEARCH = [
  { competition: 'Campeonato Mineiro', search: 'Mineiro' },
  { competition: 'Brasileirão', search: 'Serie A' },
  { competition: 'Copa do Brasil', search: 'Copa do Brasil' },
  { competition: 'Libertadores', search: 'Libertadores' },
  { competition: 'Sul-Americana', search: 'Sudamericana' },
  { competition: 'Supercopa do Brasil', search: 'Supercopa' },
];
function mapCompetition(leagueName) {
  const n = normalize(leagueName);
  if (!n) return null;
  if (/(amistoso|friendly|sub-?\d|u\d{2}\b|women|feminino|reserva|youth)/.test(n)) return null;
  if (n.includes('mineiro')) return 'Campeonato Mineiro';
  if (n.includes('copa do brasil')) return 'Copa do Brasil';
  if (n.includes('libertadores')) return 'Libertadores';
  if (n.includes('sudamericana') || n.includes('sul-americana') || n.includes('sulamericana')) return 'Sul-Americana';
  if (n.includes('supercopa')) return 'Supercopa do Brasil';
  if (n.includes('serie a') || n.includes('brasileirao') || n.includes('campeonato brasileiro')) return 'Brasileirão';
  return null;
}
function teamNameOf(v) {
  if (!v) return '';
  return typeof v === 'string' ? v : (v.name || v.teamName || '');
}
function goalScore(f, side) {
  const raw = side === 'home'
    ? (f.homeScore ?? f.homeTeamScore ?? f.match_hometeam_score ?? (f.score && f.score.home))
    : (f.awayScore ?? f.awayTeamScore ?? f.match_awayteam_score ?? (f.score && f.score.away));
  const num = Number(raw);
  return Number.isInteger(num) && num >= 0 && num <= 30 ? num : null;
}
function isFinishedFixture(f) {
  const s = normalize(f.matchPeriod || f.status || f.matchStatus || f.match_status || '');
  return ['finished', 'ft', 'aet', 'pen', 'encerrado', 'fim'].includes(s) || s.includes('finished');
}
// Converte um jogo da GOAL API para o formato do bolão, ou null se fora do
// escopo (sem Galo/Cruzeiro, fora de 2027 ou campeonato não oficial).
function parseGoalFixture(f, competitionHint) {
  if (!f || typeof f !== 'object') return null;
  const externalId = String(f.id ?? f.matchId ?? f.fixtureId ?? '').trim();
  if (!externalId) return null;
  const home = canonicalTeam(teamNameOf(f.homeTeam) || f.homeTeamName || f.match_hometeam_name);
  const away = canonicalTeam(teamNameOf(f.awayTeam) || f.awayTeamName || f.match_awayteam_name);
  if (!home || !away || normalize(home) === normalize(away)) return null;
  if (!(home === GALO || away === GALO || home === RAPOSA || away === RAPOSA)) return null;
  const leagueName = teamNameOf(f.league) || f.leagueName || '';
  const competition = mapCompetition(leagueName) || competitionHint || null;
  if (!competition || !COMPETITIONS.includes(competition)) return null;
  let kickoff = null;
  if (f.kickoffUtc) kickoff = new Date(f.kickoffUtc);
  else if (f.matchDate) kickoff = new Date(`${f.matchDate}T${f.matchTime || '00:00'}:00Z`);
  if (!kickoff || isNaN(kickoff) || kickoff.getUTCFullYear() !== 2027) return null;
  let result = null;
  if (isFinishedFixture(f)) {
    const h = goalScore(f, 'home'), a = goalScore(f, 'away');
    if (h !== null && a !== null) result = [h, a];
  }
  return { externalId, competition, home, away, kickoff: kickoff.toISOString(), result };
}
// Aplica jogos importados num grupo: deduplica pelo id externo (e reaproveita
// jogo manual idêntico), atualiza horário/placar. Rankings são calculados na
// leitura, então o placar novo já recalcula pontos automaticamente.
function applyImportedMatches(state, groupId, imported, nowIso) {
  const counts = { created: 0, updated: 0, unchanged: 0 };
  for (const imp of imported) {
    let m = state.matches.find(x => x.groupId === groupId && x.externalId === imp.externalId);
    if (!m) {
      m = state.matches.find(x => x.groupId === groupId && !x.externalId &&
        x.competition === imp.competition && normalize(x.home) === normalize(imp.home) &&
        normalize(x.away) === normalize(imp.away) &&
        Math.abs(new Date(x.kickoff) - new Date(imp.kickoff)) < 48 * 3600 * 1000);
      if (m) m.externalId = imp.externalId;
    }
    if (!m) {
      state.matches.push({
        id: crypto.randomUUID(), groupId, competition: imp.competition, home: imp.home,
        away: imp.away, kickoff: imp.kickoff, result: imp.result,
        externalId: imp.externalId, source: 'goal-api', createdAt: nowIso,
      });
      counts.created++;
      continue;
    }
    const before = JSON.stringify([m.competition, m.home, m.away, m.kickoff, m.result]);
    m.competition = imp.competition; m.home = imp.home; m.away = imp.away; m.kickoff = imp.kickoff;
    if (imp.result) m.result = imp.result; // sem placar final na fonte, mantém o manual
    m.source = 'goal-api';
    if (JSON.stringify([m.competition, m.home, m.away, m.kickoff, m.result]) !== before) counts.updated++;
    else counts.unchanged++;
  }
  return counts;
}
async function goalApiGet(fetchImpl, apiKey, pathAndQuery) {
  let res;
  try {
    res = await fetchImpl(GOAL_API_BASE + pathAndQuery, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
    });
  } catch {
    throw new HttpError(502, 'Não consegui falar com a GOAL API agora. Tente sincronizar de novo em alguns minutos.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new HttpError(502, 'A GOAL API recusou a chave configurada. Confira a variável GOAL_API_KEY no painel do Render.');
  if (res.status === 429) throw new HttpError(502, 'Limite de consultas da GOAL API atingido por hoje. Tente amanhã; o cadastro manual continua valendo.');
  if (!res.ok || data.success === false) throw new HttpError(502, 'A GOAL API respondeu com erro. Tente de novo em alguns minutos.');
  return data;
}
function pickLeague(candidates, competition) {
  const mapped = (candidates || []).filter(l => mapCompetition(l.name) === competition);
  if (!mapped.length) return null;
  const score = l => {
    const n = normalize(l.name);
    const country = normalize(teamNameOf(l.country) || l.countryName || '');
    let s = 0;
    if (country.includes('brazil') || country.includes('brasil')) s += 4;
    if (country.includes('south america') || country.includes('america do sul')) s += 2;
    if (competition === 'Campeonato Mineiro' && /(mineiro 1|mineiro - 1|modulo i\b)/.test(n)) s += 3;
    if (/(mineiro 2|serie b|serie c|serie d|sub|women|feminino)/.test(n)) s -= 5;
    return s;
  };
  return mapped.sort((a, b) => score(b) - score(a))[0];
}
// Busca os jogos de 2027 de Galo e Cruzeiro nos campeonatos oficiais.
async function fetchGoalFixtures(fetchImpl, apiKey) {
  const imported = [];
  const seen = new Set();
  const leaguesFound = [];
  for (const { competition, search } of GOAL_LEAGUE_SEARCH) {
    const found = await goalApiGet(fetchImpl, apiKey, `/leagues?search=${encodeURIComponent(search)}&limit=50`);
    const league = pickLeague(Array.isArray(found.data) ? found.data : [], competition);
    if (!league || !league.id) continue;
    leaguesFound.push(competition);
    let offset = 0;
    for (let page = 0; page < 30; page++) {
      const qs = `from=2027-01-01&to=2027-12-31&limit=100&offset=${offset}`;
      const data = await goalApiGet(fetchImpl, apiKey, `/leagues/${encodeURIComponent(league.id)}/fixtures?${qs}`);
      const rows = Array.isArray(data.data) ? data.data : [];
      for (const row of rows) {
        const parsed = parseGoalFixture(row, competition);
        if (parsed && !seen.has(parsed.externalId)) { seen.add(parsed.externalId); imported.push(parsed); }
      }
      const hasMore = data.pagination && data.pagination.hasMore;
      if (!rows.length || !hasMore) break;
      offset += rows.length;
    }
  }
  return { imported, leaguesFound };
}

/* ---------- armazenamento: arquivo local ou Postgres (DATABASE_URL) ---------- */
class Store {
  constructor(opts = {}) {
    this.dataFile = opts.dataFile || process.env.DATA_FILE || path.join(__dirname, 'data.json');
    this.databaseUrl = opts.databaseUrl !== undefined ? opts.databaseUrl : process.env.DATABASE_URL;
    this.state = emptyState();
    this.queue = Promise.resolve();
    this.pool = null;
  }
  async init() {
    if (this.databaseUrl) {
      const { Pool } = require('pg');
      this.pool = new Pool({ connectionString: this.databaseUrl, ssl: { rejectUnauthorized: false } });
      await this.pool.query('CREATE TABLE IF NOT EXISTS bolao_state (id int PRIMARY KEY, data jsonb NOT NULL)');
      const r = await this.pool.query('SELECT data FROM bolao_state WHERE id = 1');
      if (r.rows.length) this.state = Object.assign(emptyState(), r.rows[0].data);
      else await this.pool.query('INSERT INTO bolao_state (id, data) VALUES (1, $1)', [JSON.stringify(this.state)]);
    } else if (fs.existsSync(this.dataFile)) {
      this.state = Object.assign(emptyState(), JSON.parse(fs.readFileSync(this.dataFile, 'utf8')));
    }
  }
  async persist() {
    if (this.pool) {
      await this.pool.query(
        'INSERT INTO bolao_state (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data',
        [JSON.stringify(this.state)]);
    } else {
      const tmp = this.dataFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
      fs.renameSync(tmp, this.dataFile);
    }
  }
  mutate(fn) {
    const run = async () => {
      const out = fn(this.state);
      await this.persist();
      return out;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
}

/* ---------- utilidades ---------- */
const id = () => crypto.randomUUID();
function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), salt, 32).toString('hex');
}
function makeCode(state) {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from(crypto.randomBytes(6)).map(b => chars[b % chars.length]).join('');
  } while (state.groups.some(g => g.code === code));
  return code;
}
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function need(cond, status, message) { if (!cond) throw new HttpError(status, message); }
function validGoals(v) { return Number.isInteger(v) && v >= 0 && v <= 30; }
function parseScores(scores, classic) {
  need(Array.isArray(scores), 400, 'Palpite inválido.');
  need(scores.length === (classic ? 2 : 1), 400, classic ? 'No clássico são exatamente 2 palpites.' : 'Envie 1 palpite para este jogo.');
  return scores.map(s => {
    need(Array.isArray(s) && validGoals(s[0]) && validGoals(s[1]), 400, 'Placar inválido: use números de 0 a 30.');
    return [s[0], s[1]];
  });
}
function parseLongterm(body) {
  const champions = {};
  for (const comp of COMPETITIONS) {
    const v = body.champions && String(body.champions[comp] || '').trim();
    if (v) champions[comp] = canonicalTeam(v);
  }
  const table = Array.isArray(body.table) ? body.table.map(t => canonicalTeam(t)) : [];
  need(table.length === 0 || table.length === 20, 400, 'A tabela do Brasileirão precisa ter as 20 posições.');
  if (table.length === 20) {
    need(table.every(Boolean), 400, 'Preencha as 20 posições da tabela.');
    need(new Set(table.map(normalize)).size === 20, 400, 'A tabela não pode repetir times.');
  }
  return { champions, table };
}

function createApp(opts = {}) {
  const store = new Store(opts);
  const goalApiKey = opts.goalApiKey !== undefined ? opts.goalApiKey : (process.env.GOAL_API_KEY || '');
  const fetchImpl = opts.fetchImpl || fetch;
  const now = () => (opts.now ? new Date(opts.now) : (process.env.BOLAO_NOW_ISO ? new Date(process.env.BOLAO_NOW_ISO) : new Date()));

  function authUser(req) {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return null;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const session = store.state.sessions.find(s => s.tokenHash === hash);
    if (!session) return null;
    return store.state.users.find(u => u.id === session.userId) || null;
  }
  function requireUser(req) {
    const u = authUser(req);
    need(u, 401, 'Faça login para continuar.');
    return u;
  }
  function groupFor(user, groupId) {
    const g = store.state.groups.find(x => x.id === groupId);
    need(g, 404, 'Grupo não encontrado.');
    need(g.memberIds.includes(user.id), 403, 'Você não faz parte deste grupo.');
    return g;
  }
  function publicGroup(g) {
    return {
      id: g.id, name: g.name, code: g.code, ownerId: g.ownerId,
      members: g.memberIds.map(uid => {
        const u = store.state.users.find(x => x.id === uid);
        return { id: uid, name: u ? u.name : '?', owner: uid === g.ownerId };
      }),
    };
  }
  function groupDetail(user, g) {
    const matches = store.state.matches
      .filter(m => m.groupId === g.id)
      .sort((a, b) => new Date(a.kickoff) - new Date(b.kickoff))
      .map(m => {
        const mine = store.state.predictions.find(p => p.groupId === g.id && p.matchId === m.id && p.userId === user.id);
        const deadline = new Date(new Date(m.kickoff).getTime() - 10 * 60 * 1000);
        return { ...m, classic: isClassic(m), deadline: deadline.toISOString(), myPrediction: mine ? mine.scores : null };
      });
    return {
      group: publicGroup(g),
      competitions: COMPETITIONS,
      matches,
      rankings: computeRankings(store.state, g.id),
      myLongterm: store.state.longterm[`${g.id}:${user.id}`] || null,
      official: store.state.official[g.id] || null,
      longtermDeadline: LONGTERM_DEADLINE.toISOString(),
      import: {
        configured: Boolean(goalApiKey),
        source: 'GOAL API',
        ...(store.state.imports && store.state.imports[g.id] ? store.state.imports[g.id] : { status: goalApiKey ? 'never' : 'waiting_configuration' }),
      },
      serverNow: now().toISOString(),
    };
  }
  function newSession(state, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    state.sessions.push({ tokenHash: crypto.createHash('sha256').update(token).digest('hex'), userId, createdAt: now().toISOString() });
    return token;
  }

  async function route(req, res, body) {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    const send = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };

    if (req.method === 'POST' && url.pathname === '/api/register') {
      const name = String(body.name || '').trim();
      const pin = String(body.pin || '');
      need(name.length >= 2 && name.length <= 40, 400, 'Use um nome de 2 a 40 caracteres.');
      need(/^\d{4,8}$/.test(pin), 400, 'O PIN precisa ter de 4 a 8 números.');
      const out = await store.mutate(state => {
        need(!state.users.some(u => normalize(u.name) === normalize(name)), 409, 'Já existe uma conta com esse nome. Faça login ou escolha outro nome.');
        const salt = crypto.randomBytes(16).toString('hex');
        const user = { id: id(), name, salt, pinHash: hashPin(pin, salt), createdAt: now().toISOString() };
        state.users.push(user);
        return { token: newSession(state, user.id), user: { id: user.id, name: user.name } };
      });
      return send(201, out);
    }
    if (req.method === 'POST' && url.pathname === '/api/login') {
      const name = String(body.name || '').trim();
      const pin = String(body.pin || '');
      const user = store.state.users.find(u => normalize(u.name) === normalize(name));
      need(user && crypto.timingSafeEqual(Buffer.from(hashPin(pin, user.salt)), Buffer.from(user.pinHash)), 401, 'Nome ou PIN incorretos.');
      const token = await store.mutate(state => newSession(state, user.id));
      return send(200, { token, user: { id: user.id, name: user.name } });
    }

    const user = requireUser(req);

    if (req.method === 'GET' && url.pathname === '/api/me') return send(200, { user: { id: user.id, name: user.name } });
    if (req.method === 'POST' && url.pathname === '/api/logout') {
      const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const hash = crypto.createHash('sha256').update(token).digest('hex');
      await store.mutate(state => { state.sessions = state.sessions.filter(s => s.tokenHash !== hash); });
      return send(200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/groups') {
      const groups = store.state.groups.filter(g => g.memberIds.includes(user.id)).map(publicGroup);
      return send(200, { groups });
    }
    if (req.method === 'POST' && url.pathname === '/api/groups') {
      const name = String(body.name || '').trim();
      need(name.length >= 2 && name.length <= 60, 400, 'Dê um nome ao grupo (2 a 60 caracteres).');
      const g = await store.mutate(state => {
        const group = { id: id(), name, code: makeCode(state), ownerId: user.id, memberIds: [user.id], createdAt: now().toISOString() };
        state.groups.push(group);
        return group;
      });
      return send(201, { group: publicGroup(g) });
    }
    if (req.method === 'POST' && url.pathname === '/api/groups/join') {
      const code = String(body.code || '').trim().toUpperCase();
      const g = await store.mutate(state => {
        const group = state.groups.find(x => x.code === code);
        need(group, 404, 'Código de convite não encontrado. Confira e tente de novo.');
        if (!group.memberIds.includes(user.id)) group.memberIds.push(user.id);
        return group;
      });
      return send(200, { group: publicGroup(g) });
    }

    // /api/groups/:id/...
    if (parts[0] === 'api' && parts[1] === 'groups' && parts[2]) {
      const g = groupFor(user, parts[2]);
      if (req.method === 'GET' && parts.length === 3) return send(200, groupDetail(user, g));

      if (req.method === 'POST' && parts[3] === 'matches' && parts.length === 4) {
        need(g.ownerId === user.id, 403, 'Só o organizador do grupo cadastra jogos.');
        const competition = String(body.competition || '');
        const home = canonicalTeam(body.home), away = canonicalTeam(body.away);
        const kickoff = new Date(body.kickoff);
        need(COMPETITIONS.includes(competition), 400, 'Escolha um campeonato oficial da lista.');
        need(home && away && normalize(home) !== normalize(away), 400, 'Informe os dois times, diferentes entre si.');
        need(home === GALO || away === GALO || home === RAPOSA || away === RAPOSA, 400, 'Só entram jogos de Atlético-MG ou Cruzeiro.');
        need(!isNaN(kickoff) && kickoff.getUTCFullYear() === 2027, 400, 'O jogo precisa ser em 2027.');
        const m = await store.mutate(state => {
          const match = { id: id(), groupId: g.id, competition, home, away, kickoff: kickoff.toISOString(), result: null, createdAt: now().toISOString() };
          state.matches.push(match);
          return match;
        });
        return send(201, { match: { ...m, classic: isClassic(m) } });
      }

      if (req.method === 'POST' && parts[3] === 'matches' && parts[5] === 'result') {
        need(g.ownerId === user.id, 403, 'Só o organizador do grupo lança resultados.');
        need(validGoals(body.homeGoals) && validGoals(body.awayGoals), 400, 'Placar inválido: use números de 0 a 30.');
        await store.mutate(state => {
          const m = state.matches.find(x => x.id === parts[4] && x.groupId === g.id);
          need(m, 404, 'Jogo não encontrado.');
          m.result = [body.homeGoals, body.awayGoals];
        });
        return send(200, groupDetail(user, g));
      }

      if (req.method === 'POST' && parts[3] === 'matches' && parts[5] === 'prediction') {
        const m = store.state.matches.find(x => x.id === parts[4] && x.groupId === g.id);
        need(m, 404, 'Jogo não encontrado.');
        const deadline = new Date(m.kickoff).getTime() - 10 * 60 * 1000;
        need(now().getTime() < deadline, 400, 'Palpites fechados: o prazo é até 10 minutos antes do jogo.');
        need(!m.result, 400, 'Este jogo já tem resultado.');
        const scores = parseScores(body.scores, isClassic(m));
        await store.mutate(state => {
          const existing = state.predictions.find(p => p.groupId === g.id && p.matchId === m.id && p.userId === user.id);
          if (existing) { existing.scores = scores; existing.updatedAt = now().toISOString(); }
          else state.predictions.push({ id: id(), groupId: g.id, matchId: m.id, userId: user.id, scores, updatedAt: now().toISOString() });
        });
        return send(200, groupDetail(user, g));
      }

      if (req.method === 'POST' && parts[3] === 'longterm') {
        need(now() <= LONGTERM_DEADLINE, 400, 'O prazo dos palpites de campeão e tabela era 10/01/2027.');
        const pred = parseLongterm(body);
        await store.mutate(state => { state.longterm[`${g.id}:${user.id}`] = { ...pred, updatedAt: now().toISOString() }; });
        return send(200, groupDetail(user, g));
      }

      if (req.method === 'POST' && parts[3] === 'import' && parts[4] === 'sync') {
        need(g.ownerId === user.id, 403, 'Só o organizador do grupo sincroniza a importação.');
        if (!goalApiKey) {
          const info = {
            status: 'waiting_configuration',
            message: 'Importação automática aguardando configuração: cadastre a chave gratuita da GOAL API na variável GOAL_API_KEY no painel do Render. Enquanto isso, o cadastro manual continua valendo.',
            lastSyncAt: null,
          };
          await store.mutate(state => { state.imports = state.imports || {}; state.imports[g.id] = info; });
          return send(200, { import: { configured: false, source: 'GOAL API', ...info }, detail: groupDetail(user, g) });
        }
        const { imported, leaguesFound } = await fetchGoalFixtures(fetchImpl, goalApiKey);
        const counts = await store.mutate(state => applyImportedMatches(state, g.id, imported, now().toISOString()));
        const info = imported.length
          ? {
              status: 'ok',
              message: `Sincronização concluída: ${counts.created} jogo(s) novo(s), ${counts.updated} atualizado(s), ${counts.unchanged} sem mudança.`,
              lastSyncAt: now().toISOString(), counts, leaguesFound,
            }
          : {
              status: 'no_fixtures_yet',
              message: 'A GOAL API ainda não tem jogos de Atlético-MG e Cruzeiro em 2027 para importar. Nenhum jogo foi inventado; tente de novo quando as tabelas oficiais saírem ou cadastre manualmente.',
              lastSyncAt: now().toISOString(), counts, leaguesFound,
            };
        await store.mutate(state => { state.imports = state.imports || {}; state.imports[g.id] = info; });
        return send(200, { import: { configured: true, source: 'GOAL API', ...info }, detail: groupDetail(user, g) });
      }

      if (req.method === 'POST' && parts[3] === 'official') {
        need(g.ownerId === user.id, 403, 'Só o organizador lança a conferência oficial.');
        const official = parseLongterm(body);
        await store.mutate(state => { state.official[g.id] = { ...official, updatedAt: now().toISOString() }; });
        return send(200, groupDetail(user, g));
      }
    }

    throw new HttpError(404, 'Rota não encontrada.');
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('ok');
      }
      if (url.pathname.startsWith('/api/')) {
        let raw = '';
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 200000) throw new HttpError(413, 'Pedido muito grande.');
        }
        const body = raw ? JSON.parse(raw) : {};
        return await route(req, res, body);
      }
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const full = path.join(__dirname, 'public', path.basename(file));
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json; charset=utf-8', '.json': 'application/json; charset=utf-8' };
        const base = path.basename(full);
        // Service worker, manifest e HTML nunca ficam presos em cache do navegador;
        // ícones podem ser cacheados por um dia.
        const cacheControl = base.endsWith('.png')
          ? 'public, max-age=86400'
          : 'no-cache';
        const headers = { 'Content-Type': types[path.extname(full)] || 'application/octet-stream', 'Cache-Control': cacheControl };
        if (base === 'sw.js') headers['Service-Worker-Allowed'] = '/';
        res.writeHead(200, headers);
        return res.end(fs.readFileSync(full));
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Página não encontrada.');
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: status === 500 ? 'Erro interno. Tente de novo.' : err.message }));
    }
  });

  return {
    store,
    async listen(port) {
      await store.init();
      await new Promise(resolve => server.listen(port, resolve));
      return server;
    },
    close() { return new Promise(resolve => server.close(resolve)); },
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port).then(() => {
    console.log(`Bolão entre Amigos no ar na porta ${port}`);
    console.log(process.env.DATABASE_URL ? 'Banco: Postgres (DATABASE_URL)' : 'Banco: arquivo local data.json');
    console.log(process.env.GOAL_API_KEY ? 'Importação automática: GOAL API configurada' : 'Importação automática: aguardando GOAL_API_KEY');
  }).catch(err => { console.error('Falha ao iniciar:', err.message); process.exit(1); });
}

module.exports = { createApp, computeRankings, scoreOne, longtermPoints, isClassic, COMPETITIONS, parseGoalFixture, mapCompetition, applyImportedMatches };
