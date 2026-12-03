/* ============ JOOMFLIX ============ */
import {
  auth, db, provider,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signInWithPopup,
  onAuthStateChanged, signOut, updateProfile,
  doc, setDoc, getDoc, updateDoc, arrayUnion, arrayRemove
} from "./firebase.js";

const API_KEY = import.meta.env.VITE_TMDB_KEY;
const TMDB = (path) => `https://api.themoviedb.org/3${path}?api_key=${API_KEY}&language=pt-BR`;

// ---- Provedores (com suporte a idioma quando existir) ----
const PROVIDERS = [
  { id: "vidfast",   nome: "VidFast",    base: "https://vidfast.pro" },
  { id: "vidlink",   nome: "Vidlink",    base: "https://vidlink.pro" },
  { id: "vidsrccc",  nome: "VidSrc.cc",  base: "https://vidsrc.cc" },
  { id: "embedsu",   nome: "Embed.su",   base: "https://embed.su" },
  { id: "vidsrc",    nome: "VidSrc",     base: "https://vidsrc.to" },
  { id: "moviesapi", nome: "MoviesAPI",  base: "https://moviesapi.club" },
  { id: "spen",      nome: "SuperEmbed", base: "https://uembedu.com" },
  { id: "2embed",    nome: "2Embed",     base: "https://2embed.cc" },
  { id: "autoembed", nome: "AutoEmbed",  base: "https://autoembed.cc" },
  { id: "mappletv",  nome: "Mapple.tv",  base: "https://mapple.tv" },
];

// idioma: "dublado" | "legendado"
function providerUrl(prov, tipo, id, temp, ep, idioma) {
  const lang = idioma === "dublado" ? "pt" : "pt-BR"; // maioria usa pt-BR p/ legenda
  const movie = tipo === "movie";
  switch (prov) {
    case "vidfast":   return movie ? `https://vidfast.pro/movie/${id}?sub=${lang}`          : `https://vidfast.pro/tv/${id}/${temp}/${ep}?sub=${lang}`;
    case "vidlink":   return movie ? `https://vidlink.pro/movie/${id}?lang=pt`              : `https://vidlink.pro/tv/${id}/${temp}/${ep}?lang=pt`;
    case "vidsrccc":  return movie ? `https://vidsrc.cc/v2/embed/movie/${id}?ds_lang=pt`    : `https://vidsrc.cc/v2/embed/tv/${id}/${temp}/${ep}?ds_lang=pt`;
    case "embedsu":   return movie ? `https://embed.su/embed/movie/${id}`                   : `https://embed.su/embed/tv/${id}/${temp}/${ep}`;
    case "vidsrc":    return movie ? `https://vidsrc.to/embed/movie/${id}`                  : `https://vidsrc.to/embed/tv/${id}/${temp}/${ep}`;
    case "moviesapi": return movie ? `https://moviesapi.club/movie/${id}`                   : `https://moviesapi.club/tv/${id}/${temp}/${ep}`;
    case "spen":      return movie ? `https://uembedu.com/e/${id}`                          : `https://uembedu.com/e/${id}/${temp}/${ep}`;
    case "2embed":    return movie ? `https://2embed.cc/embed/${id}`                        : `https://2embed.cc/embedtv/${id}&s=${temp}&e=${ep}`;
    case "autoembed": return movie ? `https://autoembed.cc/embed/movie/${id}`               : `https://autoembed.cc/embed/tv/${id}/${temp}/${ep}`;
    case "mappletv":  return movie ? `https://mapple.tv/embed/movie/${id}`                  : `https://mapple.tv/embed/tv/${id}/${temp}/${ep}`;
  }
}

// ---- Bloqueio de popup da própria página ----
window.open = function (url) { console.log("[popup bloqueado]", url); return null; };

// ---- Saúde das fontes ----
const health = () => { try { return JSON.parse(localStorage.getItem("jf_health") || "{}"); } catch { return {}; } };
const penalizar = p => { const h = health(); h[p] = (h[p]||0)+1; localStorage.setItem("jf_health", JSON.stringify(h)); };
const premiar   = p => { const h = health(); h[p] = Math.max(0,(h[p]||0)-2); localStorage.setItem("jf_health", JSON.stringify(h)); };
const ordenados = () => { const h = health(); return [...PROVIDERS].sort((a,b)=>(h[a.id]||0)-(h[b.id]||0)); };

function ping(base, ms = 4000) {
  return new Promise(res => {
    const c = new AbortController();
    const t = setTimeout(() => { c.abort(); res(false); }, ms);
    fetch(base + "/favicon.ico", { mode: "no-cors", signal: c.signal })
      .then(() => { clearTimeout(t); res(true); }).catch(() => { clearTimeout(t); res(false); });
  });
}

// ---- Estado ----
let atual = null, fila = [], idxFonte = 0, fallbackTimer = null, episodiosCache = [];
let usuario = null; // usuário firebase logado
const $ = id => document.getElementById(id);

// ---- Auth ----
function abrirAuth() { $("authModal").hidden = false; }
function fecharAuth() { $("authModal").hidden = true; }
function erroAuth(msg) { const e = $("authErro"); e.textContent = msg; e.hidden = false; }

async function entrarEmail() {
  try {
    await signInWithEmailAndPassword(auth, $("authEmail").value.trim(), $("authSenha").value);
    fecharAuth();
  } catch (e) { erroAuth(traduzErro(e.code)); }
}
async function cadastrarEmail() {
  try {
    const cred = await createUserWithEmailAndPassword(auth, $("authEmail").value.trim(), $("authSenha").value);
    await setDoc(doc(db, "usuarios", cred.user.uid), { lista: [], continuar: [], criado: Date.now() });
    fecharAuth();
  } catch (e) { erroAuth(traduzErro(e.code)); }
}
async function entrarGoogle() {
  try { await signInWithPopup(auth, provider); fecharAuth(); }
  catch (e) { erroAuth("Falha no login com Google: " + e.code); }
}
async function sair() { await signOut(auth); location.reload(); }
function traduzErro(code) {
  return {
    "auth/invalid-email": "E-mail inválido.",
    "auth/missing-password": "Digite a senha.",
    "auth/weak-password": "Senha muito curta (mín. 6).",
    "auth/email-already-in-use": "E-mail já cadastrado — use Entrar.",
    "auth/invalid-credential": "E-mail ou senha errados.",
    "auth/popup-closed-by-user": "Janela do Google fechada.",
  }[code] || "Erro: " + code;
}

onAuthStateChanged(auth, async (user) => {
  usuario = user;
  if (user) {
    $("loginBtn").hidden = true;
    $("userChip").hidden = false;
    $("userNome").textContent = (user.displayName || user.email).split(" ")[0];
    $("userFoto").src = user.photoURL || "https://ui-avatars.com/api/?name=" + encodeURIComponent(user.email[0].toUpperCase()) + "&background=e50914&color=fff";
    await sincronizarDoFirestore();
  } else {
    $("loginBtn").hidden = false;
    $("userChip").hidden = true;
  }
});

// ---- Firestore: minha lista + continuar ----
async function docUsuario() {
  const ref = doc(db, "usuarios", usuario.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) await setDoc(ref, { lista: [], continuar: [] });
  return ref;
}
async function sincronizarDoFirestore() {
  if (!usuario) return montarListasLocais();
  try {
    const snap = await getDoc(await docUsuario());
    const data = snap.data() || {};
    montarRow("rowLista", data.lista || [], $("listaSec"));
    montarRow("rowContinuar", (data.continuar || []).slice(0, 10), $("continuarSec"));
  } catch (e) { console.warn("Firestore offline, usando local", e); montarListasLocais(); }
}
function montarListasLocais() {
  montarRow("rowLista", JSON.parse(localStorage.getItem("jf_lista") || "[]"), $("listaSec"));
  montarRow("rowContinuar", JSON.parse(localStorage.getItem("jf_continuar") || "[]"), $("continuarSec"));
}
async function salvarColecao(nome, item) {
  localStorage.setItem(nome, JSON.stringify(item.slice(0, 20)));
  if (!usuario) return montarListasLocais();
  try {
    await updateDoc(await docUsuario(), nome === "jf_lista" ? { lista: item } : { continuar: item });
    await sincronizarDoFirestore();
  } catch { montarListasLocais(); }
}

async function toggleFavorito() {
  if (!atual) return;
  let lista = JSON.parse(localStorage.getItem("jf_lista") || "[]");
  const existe = lista.some(x => x.id === atual.id && x.tipo === atual.tipo);
  if (existe) {
    lista = lista.filter(x => !(x.id === atual.id && x.tipo === atual.tipo));
    $("favBtn").textContent = "🤍 Minha lista";
  } else {
    lista.unshift({ id: atual.id, tipo: atual.tipo, nome: atual.nome, poster: atual.poster });
    $("favBtn").textContent = "❤️ Na minha lista";
  }
  await salvarColecao("jf_lista", lista);
}

function salvarProgresso() {
  if (!atual) return;
  let lista = JSON.parse(localStorage.getItem("jf_continuar") || "[]");
  lista = lista.filter(x => !(x.id === atual.id && x.tipo === atual.tipo));
  lista.unshift({ id: atual.id, tipo: atual.tipo, nome: atual.nome, poster: atual.poster, temp: atual.temp, ep: atual.ep });
  salvarColecao("jf_continuar", lista);
}

async function montarRow(containerId, lista, sec) {
  if (!lista.length) { sec.hidden = true; return; }
  sec.hidden = false;
  const row = $(containerId); row.innerHTML = "";
  for (const item of lista) {
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `<img src="${item.poster}" alt="" loading="lazy"><span class="card-title">${item.nome}</span>`;
    card.onclick = async () => {
      $("searchBox").value = item.id;
      await buscar();
      if (item.tipo === "tv" && item.temp) {
        $("temp").value = item.temp;
        await carregarEpisodios(item.id, item.temp);
        if (item.ep) $("ep").value = item.ep;
      }
      play();
    };
    row.appendChild(card);
  }
}

// ---- Busca ----
async function buscar() {
  const q = $("searchBox").value.trim();
  if (!q) return alert("Digite um ID ou nome.");
  $("suggest").hidden = true;

  if (/^\d+$/.test(q)) {
    let r = await fetch(TMDB(`/movie/${q}`));
    if (r.ok) return preencher(await r.json(), "movie");
    r = await fetch(TMDB(`/tv/${q}`));
    if (r.ok) { const s = await r.json(); preencher(s, "tv"); return carregarTemporadas(s); }
    return alert("ID não encontrado.");
  }
  const r = await fetch(TMDB(`/search/multi&query=${encodeURIComponent(q)}`).replace("?api_key", "&api_key"));
  const data = await r.json();
  const hit = (data.results || []).find(x => ["movie","tv"].includes(x.media_type));
  if (!hit) return alert("Nada encontrado.");
  hit.media_type === "movie" ? preencher(hit, "movie") : (preencher(hit, "tv"), carregarTemporadas(hit));
}

// Autocomplete
let suggestTimer;
$("searchBox").addEventListener("input", e => {
  clearTimeout(suggestTimer);
  const q = e.target.value.trim();
  if (q.length < 2 || /^\d+$/.test(q)) return ($("suggest").hidden = true);
  suggestTimer = setTimeout(async () => {
    const r = await fetch(TMDB(`/search/multi&query=${encodeURIComponent(q)}`).replace("?api_key", "&api_key"));
    const data = await r.json();
    const box = $("suggest"); box.innerHTML = "";
    for (const item of (data.results || []).slice(0, 6)) {
      if (!["movie","tv"].includes(item.media_type)) continue;
      const div = document.createElement("div");
      div.className = "suggest-item";
      div.innerHTML = `${item.poster_path ? `<img src="https://image.tmdb.org/t/p/w92${item.poster_path}">` : "🎞"}<span>${item.title||item.name} <small>(${(item.release_date||item.first_air_date||"?").slice(0,4)} · ${item.media_type==="movie"?"filme":"série"})</small></span>`;
      div.onclick = () => {
        $("searchBox").value = item.title || item.name;
        box.hidden = true;
        item.media_type === "movie" ? preencher(item, "movie") : (preencher(item, "tv"), carregarTemporadas(item));
      };
      box.appendChild(div);
    }
    box.hidden = box.children.length === 0;
  }, 350);
});
document.addEventListener("click", e => {
  if (!e.target.closest(".search") && !e.target.closest(".suggest")) $("suggest").hidden = true;
});

// ---- Detalhes ----
function preencher(d, tipo) {
  atual = { tipo, id: d.id, nome: d.title || d.name, temp: 1, ep: 1,
            poster: d.poster_path ? `https://image.tmdb.org/t/p/w300${d.poster_path}` : "" };
  $("info").hidden = false;
  $("poster").src = atual.poster;
  $("titulo").textContent = atual.nome;
  $("meta").innerHTML =
    `<span class="badge">⭐ ${d.vote_average?.toFixed(1) ?? "?"}</span>` +
    `<span class="badge">${(d.release_date || d.first_air_date || "?").slice(0,4)}</span>` +
    `<span class="badge">${tipo === "movie" ? "Filme" : "Série"}</span>` +
    (d.genres ? d.genres.slice(0,3).map(g => `<span class="badge">${g.name}</span>`).join("") : "");
  $("sinopse").textContent = d.overview || "Sem sinopse.";
  $("seletor").hidden = tipo !== "tv";
  const lista = JSON.parse(localStorage.getItem("jf_lista") || "[]");
  $("favBtn").textContent = lista.some(x => x.id === atual.id && x.tipo === tipo) ? "❤️ Na minha lista" : "🤍 Minha lista";
  voltar();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function carregarTemporadas(serie) {
  const selT = $("temp"); selT.innerHTML = "";
  for (const t of serie.seasons.filter(s => s.season_number > 0 || s.episode_count > 0))
    selT.add(new Option(`T${t.season_number} (${t.episode_count} ep)`, t.season_number));
  selT.onchange = () => carregarEpisodios(atual.id, selT.value);
  await carregarEpisodios(atual.id, selT.value);
}
async function carregarEpisodios(id, temp) {
  const r = await fetch(TMDB(`/tv/${id}/season/${temp}`));
  episodiosCache = (await r.json()).episodes || [];
  const selE = $("ep"); selE.innerHTML = "";
  for (const ep of episodiosCache)
    selE.add(new Option(`E${ep.episode_number} — ${ep.name}`, ep.episode_number));
}

// ---- Play + fallback ----
async function play() {
  $("playerWrap").hidden = false;
  $("player").scrollIntoView({ behavior: "smooth" });
  setStatus("🔎 Testando fontes…");
  $("loadingSpinner").classList.add("on");

  const ord = ordenados();
  const pings = await Promise.all(ord.map(p => ping(p.base)));
  fila = ord.map((p,i)=>({...p, ok:pings[i]})).sort((a,b)=>(b.ok?1:0)-(a.ok?1:0)).map(p=>p.id);

  if (atual.tipo === "tv") { atual.temp = +$("temp").value; atual.ep = +$("ep").value; }
  salvarProgresso();
  tentarFonte(0);
}

function tentarFonte(idx) {
  if (idx >= fila.length) { setStatus("❌ Todas as fontes falharam. Troque o áudio (dublado/legendado) ou tente depois."); return; }
  idxFonte = idx;
  const prov = fila[idx];
  $("provider").value = prov;
  const idioma = $("idioma").value;
  const url = providerUrl(prov, atual.tipo, atual.id, atual.temp, atual.ep, idioma);
  $("playerTitle").textContent = atual.nome + (atual.tipo === "tv" ? ` — T${atual.temp}E${atual.ep} · ${idioma}` : ` · ${idioma}`);
  setStatus(`↻ ${PROVIDERS.find(p=>p.id===prov).nome} — carregando…`);
  $("loadingSpinner").classList.add("on");
  $("player").src = url;

  clearTimeout(fallbackTimer);
  if ($("autoFallback").checked) {
    fallbackTimer = setTimeout(() => {
      if ($("playerStatus").textContent.includes("carregando")) { penalizar(prov); tentarFonte(idx+1); }
    }, 9000);
  }
}

const setStatus = s => $("playerStatus").textContent = s;

$("player").addEventListener("load", function () {
  if (!this.src || this.src === "about:blank") return;
  setStatus("✓ Fonte carregada");
  $("loadingSpinner").classList.remove("on");
  clearTimeout(fallbackTimer);
  premiar(fila[idxFonte]);
});

function proxEp() {
  if (atual?.tipo !== "tv") return;
  const sT = $("temp"), sE = $("ep");
  if (sE.selectedIndex < sE.options.length - 1) sE.selectedIndex++;
  else if (sT.selectedIndex < sT.options.length - 1) {
    sT.selectedIndex++;
    carregarEpisodios(atual.id, sT.value).then(() => { sE.selectedIndex = 0; trocarEp(); });
    return;
  } else return alert("Último episódio!");
  trocarEp();
}
function epAnterior() {
  if (atual?.tipo !== "tv") return;
  const sT = $("temp"), sE = $("ep");
  if (sE.selectedIndex > 0) sE.selectedIndex--;
  else if (sT.selectedIndex > 0) {
    sT.selectedIndex--;
    carregarEpisodios(atual.id, sT.value).then(() => { sE.selectedIndex = sE.options.length-1; trocarEp(); });
    return;
  } else return;
  trocarEp();
}
function trocarEp() {
  atual.temp = +$("temp").value; atual.ep = +$("ep").value;
  salvarProgresso(); tentarFonte(idxFonte);
}
$("provider").addEventListener("change", e => tentarFonte(Math.max(0, fila.indexOf(e.target.value))));
$("idioma").addEventListener("change", () => { if (!$("playerWrap").hidden) tentarFonte(idxFonte); });

function voltar() {
  clearTimeout(fallbackTimer);
  $("player").src = "about:blank";
  $("playerWrap").hidden = true;
  $("loadingSpinner").classList.remove("on");
}

// ---- Sortear ----
async function sortear() {
  const page = Math.floor(Math.random()*20)+1;
  const r = await fetch(TMDB(`/trending/all/week&page=${page}`).replace("?api_key","&api_key"));
  const hits = ((await r.json()).results || []).filter(x => ["movie","tv"].includes(x.media_type));
  if (!hits.length) return;
  const hit = hits[Math.floor(Math.random()*hits.length)];
  hit.media_type === "movie" ? preencher(hit, "movie") : (preencher(hit, "tv"), carregarTemporadas(hit));
}

// ---- Fileiras ----
const FAMOSOS = [27205,155,550,603,157336,122,769,299534,24428,693134,634649,1726].map(id=>({id,tipo:"movie"}));
const SERIES = [71446,1396,66732,1399,94605,60059,94997,60625,1418,1668,456,71712].map(id=>({id,tipo:"tv"}));

function criarCard(d, tipo, fn) {
  const c = document.createElement("div");
  c.className = "card";
  c.innerHTML = `<img src="https://image.tmdb.org/t/p/w300${d.poster_path}" alt="" loading="lazy"><span class="card-title">${d.title||d.name}</span>`;
  c.onclick = fn;
  return c;
}
async function montarFila(containerId, lista) {
  const row = $(containerId);
  await Promise.all(lista.map(async item => {
    try {
      const r = await fetch(TMDB(`/${item.tipo}/${item.id}`));
      if (!r.ok) return;
      const d = await r.json();
      if (!d.poster_path) return;
      row.appendChild(criarCard(d, item.tipo, () =>
        item.tipo === "movie" ? preencher(d, "movie") : (preencher(d, "tv"), carregarTemporadas(d))));
    } catch {}
  }));
}

// ---- Init ----
window.addEventListener("DOMContentLoaded", () => {
  const sel = $("provider");
  for (const p of ordenados()) sel.add(new Option(p.nome, p.id));
  montarFila("rowFamosos", FAMOSOS);
  montarFila("rowSeries", SERIES);
  montarListasLocais();

  // adblocker detect
  const bait = document.createElement("div");
  bait.className = "ad-banner adsbox ad-slot pub_300x250";
  bait.style.cssText = "position:absolute;left:-9999px;height:1px;";
  document.body.appendChild(bait);
  setTimeout(() => {
    const bloqueado = bait.offsetHeight === 0 || getComputedStyle(bait).display === "none";
    bait.remove();
    if (!bloqueado) $("adblockBanner").hidden = false;
  }, 300);

  $("searchBox").addEventListener("keydown", e => e.key === "Enter" && buscar());
  window.buscar = buscar; window.play = play; window.sortear = sortear;
  window.abrirAuth = abrirAuth; window.fecharAuth = fecharAuth;
  window.entrarEmail = entrarEmail; window.cadastrarEmail = cadastrarEmail;
  window.entrarGoogle = entrarGoogle; window.sair = sair;
  window.proxEp = proxEp; window.epAnterior = epAnterior;
  window.voltar = voltar; window.toggleFavorito = toggleFavorito;
});

document.addEventListener("keydown", e => {
  if ($("playerWrap").hidden) return;
  if (e.key === "Escape") voltar();
  if (e.key === "n") proxEp();
  if (e.key === "p") epAnterior();
});