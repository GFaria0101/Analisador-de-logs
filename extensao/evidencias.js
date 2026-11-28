const MUNDO_CLIQUES = "analisador-de-logs";
const BINDING_CLIQUE = "__analisadorRegistarClique";
const MAX_CLIQUES = 80;
const ORCAMENTO_IMAGENS_BASE64 = 4000000;
const TEMPO_LIMITE_PRINT_MS = 3500;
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
  if (!dados || typeof dados.elemento !== "string") return;
  const clique = {
    id: ++captura.totalCliques,
    instante: Date.now(),
    rota: enderecoSemConsulta(dados.url, true) || captura.rota,
    titulo: dados.titulo,
    elemento: dados.elemento,
    etiqueta: dados.etiqueta,
    teclado: dados.teclado,
  };
  captura.cliques.push(clique);
  if (captura.cliques.length > MAX_CLIQUES) captura.cliques.shift();
}

async function compactarPrint(data) {
  if (data.length <= MAX_IMAGEM_BASE64) return data;
  const bytes = Uint8Array.from(atob(data), caractere => caractere.charCodeAt(0));
  const imagem = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
  try {
    for (const larguraMaxima of [1280, 800]) {
      const escala = Math.min(1, larguraMaxima / Math.max(imagem.width, imagem.height));
      const tela = new OffscreenCanvas(
        Math.max(1, Math.round(imagem.width * escala)),
        Math.max(1, Math.round(imagem.height * escala)),
      );
      tela.getContext("2d").drawImage(imagem, 0, 0, tela.width, tela.height);
      const jpeg = await tela.convertToBlob({ type: "image/jpeg", quality: 0.55 });
      if (jpeg.size > MAX_IMAGEM_BASE64 * 0.75) continue;
      const reduzida = new Uint8Array(await jpeg.arrayBuffer());
      let binario = "";
      for (let inicio = 0; inicio < reduzida.length; inicio += 16384) {
        binario += String.fromCharCode(...reduzida.subarray(inicio, inicio + 16384));
      }
      return btoa(binario);
    }
    throw new Error("A imagem excedeu o tamanho máximo mesmo depois de reduzida.");
  } finally {
    imagem.close();
  }
}

async function capturarImagem(alvo) {
  try {
    const { data } = await chrome.debugger.sendCommand(alvo, "Page.captureScreenshot", {
      format: "jpeg", quality: 55, captureBeyondViewport: false,
    });
    if (data) return data;
  } catch {
    // Tenta novamente a partir da vista do renderizador da mesma aba.
  }
  const { data } = await chrome.debugger.sendCommand(alvo, "Page.captureScreenshot", {
    format: "jpeg", quality: 45, fromSurface: false, captureBeyondViewport: false,
  });
  if (!data) throw new Error("O navegador devolveu uma imagem vazia.");
  return data;
}

function pedirPrint(captura, erro) {
  if (captura.caracteresPrint >= ORCAMENTO_IMAGENS_BASE64) {
    erro.print = "limite";
    return;
  }
  erro.print = "pendente";
  let timer;
  const limite = new Promise((_, rejeitar) => {
    timer = setTimeout(() => rejeitar(new Error("O navegador excedeu o tempo de captura da imagem.")), TEMPO_LIMITE_PRINT_MS);
  });

  const tarefa = Promise.race([
    capturarImagem({ tabId: captura.tabId }).then(compactarPrint),
    limite,
  ]).then(data => {
    if (captura.caracteresPrint + data.length > ORCAMENTO_IMAGENS_BASE64) {
      erro.print = "limite";
      return;
    }
    captura.prints[erro.id] = data;
    captura.caracteresPrint += data.length;
    erro.print = "incluído";
  }).catch(erroCaptura => {
    erro.print = "indisponível";
    erro.detalhePrint = String(erroCaptura.message || erroCaptura).slice(0, 250);
  }).finally(() => clearTimeout(timer));

  captura.tarefasPrint.push(tarefa);
}
