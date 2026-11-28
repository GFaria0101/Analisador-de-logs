const MUNDO_CLIQUES = "analisador-de-logs";
const BINDING_CLIQUE = "__analisadorRegistarClique";
const MAX_CLIQUES = 80;
const MAX_PRINTS = 8;
const MAX_IMAGEM_BASE64 = 300000;
const INTERVALO_CLIQUE_MS = 15000;

function observarCliques() {
  if (window !== window.top) return;
  globalThis.__analisadorCliques?.abort();
  const controlador = new AbortController();
  globalThis.__analisadorCliques = controlador;
  document.addEventListener("click", evento => {
    if (!evento.isTrusted || typeof globalThis.__analisadorRegistarClique !== "function") return;
    const alvo = evento.composedPath().find(item => item instanceof Element);
    if (!alvo) return;
    const controlo = alvo.closest("button,a,input,select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=tab]");
    const elemento = controlo || alvo;
    const etiqueta = elemento.getAttribute("aria-label") || elemento.getAttribute("title") ||
      (controlo && !elemento.matches("input,select,textarea") ? elemento.textContent : "") || "";
    globalThis.__analisadorRegistarClique(JSON.stringify({
      elemento: elemento.localName,
      etiqueta: etiqueta.trim().replace(/\s+/g, " ").slice(0, 140),
      titulo: document.title.slice(0, 140),
      url: location.href,
      x: evento.clientX,
      y: evento.clientY,
      teclado: evento.detail === 0,
    }));
  }, { capture: true, passive: true, signal: controlador.signal });
}

async function iniciarCliques(alvo, captura) {
  const enviar = (metodo, dados) => chrome.debugger.sendCommand(alvo, metodo, dados);
  const expression = `(${observarCliques.toString()})()`;
  await enviar("Runtime.addBinding", { name: BINDING_CLIQUE, executionContextName: MUNDO_CLIQUES });
  const { identifier } = await enviar("Page.addScriptToEvaluateOnNewDocument", {
    source: expression, worldName: MUNDO_CLIQUES,
  });
  captura.scriptCliques = identifier;
  const { executionContextId } = await enviar("Page.createIsolatedWorld", {
    frameId: captura.framePrincipal, worldName: MUNDO_CLIQUES,
  });
  const resultado = await enviar("Runtime.evaluate", { expression, contextId: executionContextId });
  if (resultado.exceptionDetails) throw new Error("Falha ao observar cliques.");
}

async function pararCliques(alvo, captura) {
  if (!captura.scriptCliques) return;
  const enviar = (metodo, dados) => chrome.debugger.sendCommand(alvo, metodo, dados);
  await enviar("Page.removeScriptToEvaluateOnNewDocument", { identifier: captura.scriptCliques });
  const { executionContextId } = await enviar("Page.createIsolatedWorld", {
    frameId: captura.framePrincipal, worldName: MUNDO_CLIQUES,
  });
  await enviar("Runtime.evaluate", {
    expression: "globalThis.__analisadorCliques?.abort()",
    contextId: executionContextId,
  });
}

function guardarClique(captura, payload) {
  let dados;
  try {
    dados = JSON.parse(payload);
  } catch {
    return;
  }
  if (!dados || typeof dados.elemento !== "string" || !Number.isFinite(dados.x) || !Number.isFinite(dados.y)) return;
  const clique = {
    id: ++captura.totalCliques,
    instante: Date.now(),
    rota: enderecoSemConsulta(dados.url, true) || captura.rota,
    titulo: dados.titulo,
    elemento: dados.elemento,
    etiqueta: dados.etiqueta,
    x: dados.x,
    y: dados.y,
    teclado: dados.teclado,
  };
  captura.cliques.push(clique);
  if (captura.cliques.length > MAX_CLIQUES) captura.cliques.shift();
}

function pedirPrint(captura, erro) {
  if (!captura.comPrints || erro.tipo === "Aviso HTTP") return;
  if (captura.totalPrints >= MAX_PRINTS) {
    erro.print = "limite";
    return;
  }
  captura.totalPrints++;
  erro.print = "pendente";
  const tarefa = chrome.debugger.sendCommand({ tabId: captura.tabId }, "Page.captureScreenshot", {
    format: "jpeg", quality: 45, captureBeyondViewport: false,
  }).then(({ data }) => {
    if (!data || data.length > MAX_IMAGEM_BASE64) {
      erro.print = "indisponível";
      return;
    }
    captura.prints[erro.id] = data;
    erro.print = "incluído";
  }).catch(() => { erro.print = "indisponível"; });
  captura.tarefasPrint.push(tarefa);
}
