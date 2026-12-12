const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const raiz = path.join(__dirname, "..", "extensao");
const ler = nome => fs.readFileSync(path.join(raiz, nome), "utf8");
const manifest = JSON.parse(ler("manifest.json"));
const base = "https://exemplo.invalid";
const parede = 1797000000;
const inicioPedido = (id, url, timestamp = 20) => ({
  requestId: id, timestamp, wallTime: parede + timestamp,
  request: { url, method: "POST", headers: { Authorization: "token-sintetico" }, postData: "corpo-sintetico" },
});
const resposta = (status = 200) => ({
  status, protocol: "h2", mimeType: "application/json",
  headers: { "Set-Cookie": "cookie-sintetico" },
});
const plano = valor => JSON.parse(JSON.stringify(valor));

function worker() {
  const ouvir = {};
  const guardados = {};
  const evento = nome => ({ addListener: fn => { ouvir[nome] = fn; } });
  const chrome = {
    debugger: { onEvent: evento("rede"), onDetach: evento("detach"), detach: async () => {} },
    tabs: { onUpdated: evento("updated"), onRemoved: evento("removed") },
    runtime: { onMessage: evento("mensagem"), getURL: n => "chrome-extension://teste/" + n, getManifest: () => manifest },
    storage: { session: {
      set: async items => Object.assign(guardados, items),
      get: async chave => ({ [chave]: guardados[chave] }),
    } },
  };
  const ctx = vm.createContext({ chrome, URL, setTimeout, clearTimeout, console });
  ctx.importScripts = (...files) => files.forEach(n => vm.runInContext(ler(n), ctx, { filename: n }));
  ctx.importScripts("captura.js");
  vm.runInContext(`
    capturas.set(3, {
      fase: "capturando", recebendo: true, inicio: Date.now(),
      principal: { execucoes: new Map(), frames: new Map(), requisicoes: new Map() },
      contextos: new Map([["filho", { execucoes: new Map(), frames: new Map(), requisicoes: new Map() }]]),
      erros: new Map(), har: criarCapturaHar(), cliques: [], prints: {}, tarefasPrint: new Set(), pontosCliques: [],
    });
  `, ctx);
  return {
    ctx,
    rede: (metodo, dados, sessionId) => ouvir.rede({ tabId: 3, sessionId }, "Network." + metodo, dados),
    mensagem: acao => new Promise(resolve => ouvir.mensagem({ acao, tabId: 3 }, { url: chrome.runtime.getURL("painel.html") }, resolve)),
  };
}

test("HAR usa os eventos existentes sem copiar segredos; rota, tempo e redirecionamento são preservados", async () => {
  const w = worker();
  w.rede("requestWillBeSent", inicioPedido("1", "https://usuario-sintetico:senha-sintetica@exemplo.invalid/catalago?chave=segredo-sintetico#privado"));
  w.rede("requestWillBeSent", inicioPedido("1", base + "/iframe", 20.05), "filho");
  w.rede("requestWillBeSent", { ...inicioPedido("1", base + "/destino?sessao=privada", 20.1), redirectResponse: resposta(302) });
  w.rede("responseReceived", { requestId: "1", timestamp: 20.2, response: resposta() });
  w.rede("loadingFinished", { requestId: "1", timestamp: 20.4 });
  w.rede("loadingFailed", { requestId: "1", timestamp: 20.15, canceled: true }, "filho");
  await vm.runInContext("encerrar(3, capturas.get(3))", w.ctx);
  const { har } = await w.mensagem("exportar");
  const { log } = plano(har);
  assert.equal(log.version, "1.2");
  assert.equal(log.creator.version, manifest.version);
  assert.equal(log.entries.length, 3);
  const [redirecionado, filho, sucesso] = log.entries;
  assert.equal(redirecionado.request.url, base + "/catalago");
  assert.equal(redirecionado.response.status, 302);
  assert.equal(redirecionado.response.redirectURL, base + "/destino");
  assert.equal(filho.request.url, base + "/iframe");
  assert.equal(filho._estado, "cancelado");
  assert.equal(sucesso.request.method, "POST");
  assert.equal(sucesso.response.status, 200);
  assert.equal(sucesso.time, 300);
  assert.deepEqual(sucesso.timings, { send: 0, wait: 100, receive: 200 });
  for (const e of log.entries) {
    assert.deepEqual(e.request.headers, []);
    assert.deepEqual(e.response.cookies, []);
    assert.deepEqual(e.request.queryString, []);
    assert.equal(e.request.postData, undefined);
    assert.equal(e.response.content.text, undefined);
  }
  assert.doesNotMatch(JSON.stringify(log), /segredo-sintetico|usuario-sintetico|senha-sintetica|token-sintetico|corpo-sintetico|cookie-sintetico|privado|privada/);
  vm.runInContext("capturas.clear()", w.ctx);
  assert.deepEqual(plano((await w.mensagem("exportar")).har), plano(har));
  assert.equal((await w.mensagem("estado")).har, undefined);
});

test("HAR inclui capturas vazias, ignora protocolos não HTTP e limita o volume", async () => {
  const w = worker();
  assert.equal((await w.mensagem("exportar")).har.log.entries.length, 0);
  w.rede("requestWillBeSent", inicioPedido("interno", "data:text/plain,nao-exportar"));
  for (let i = 0; i < 502; ++i) w.rede("requestWillBeSent", inicioPedido(String(i), base + "/" + i));
  const { log } = (await w.mensagem("exportar")).har;
  assert.equal(log.entries.length, 500);
  assert.equal(log._requisicoesOmitidas, 2);
  assert.equal(log.entries[0]._estado, "incompleto");
  assert.equal(log.entries[0].response.status, 0);
});

function no() {
  return {
    hidden: true, textContent: "", eventos: {}, outerHTML: "<main>Relatório de teste</main>",
    append() {}, replaceChildren() {}, remove() {},
    addEventListener(tipo, fn) { this.eventos[tipo] = fn; },
  };
}

test("o botão da extensão baixa HTML e HAR e permite baixar novamente só o HAR", async () => {
  const arquivos = [];
  const blobs = new Map();
  const elementos = new Map(["#site", "#iniciar", "#rapida", "#parar", "#exportar", "#baixar-har", "#estado", "#resultados"].map(id => [id, no()]));
  const documento = {
    body: no(),
    querySelector: id => elementos.get(id),
    createDocumentFragment: no,
    createElement(tag) {
      const n = no();
      if (tag === "a") n.click = () => arquivos.push([n.download, blobs.get(n.href)]);
      return n;
    },
  };
  const relatorio = { fase: "concluida", inicio: Date.now(), erros: [], cliques: [], har: { log: { version: "1.2", entries: [] } } };
  const chrome = {
    tabs: { query: async () => [{ id: 3, title: "Teste", url: base }] },
    runtime: { sendMessage: async () => relatorio },
  };
  class URLTeste extends URL {
    static createObjectURL(blob) {
      const chave = String(blobs.size);
      blobs.set(chave, blob);
      return chave;
    }
    static revokeObjectURL() {}
  }
  const ctx = vm.createContext({
    chrome, document: documento, URL: URLTeste, Blob, setTimeout: () => 1, clearTimeout() {},
  });
  vm.runInContext(ler("painel.js"), ctx, { filename: "painel.js" });
  await new Promise(resolve => setImmediate(resolve));
  await elementos.get("#exportar").eventos.click();
  assert.equal(arquivos.length, 2, elementos.get("#estado").textContent);
  const [[nomeHtml, html], [nomeHar, har]] = arquivos;
  assert.match(nomeHtml, /\.html$/);
  assert.equal(nomeHar, nomeHtml.replace(/\.html$/, ".har"));
  assert.match(await html.text(), /<!doctype html>/);
  assert.deepEqual(JSON.parse(await har.text()), relatorio.har);
  assert.equal(elementos.get("#baixar-har").hidden, false);
  elementos.get("#baixar-har").eventos.click();
  assert.equal(arquivos.length, 3);
  assert.equal(arquivos[2][0], nomeHar);
  delete relatorio.har;
  await elementos.get("#exportar").eventos.click();
  assert.equal(arquivos.length, 4);
  assert.match(arquivos[3][0], /\.html$/);
  assert.equal(elementos.get("#baixar-har").hidden, true);
  assert.match(elementos.get("#estado").textContent, /nova captura/);
});
