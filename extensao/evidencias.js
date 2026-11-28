const MUNDO_CLIQUES = "analisador-de-logs";
const BINDING_CLIQUE = "__analisadorRegistarClique";
const MAX_CLIQUES = 80;
const MAX_MARCADORES_PRINT = 6;
const ORCAMENTO_IMAGENS_BASE64 = 4000000;
const TEMPO_LIMITE_PRINT_MS = 3500;
const MAX_IMAGEM_BASE64 = 300000;
const MAX_PRINTS_PENDENTES = 8;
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
    const instante = Date.now();
    const vista = window.visualViewport;
    const ponto = evento.detail > 0 && vista ? {
      x: (evento.clientX - vista.offsetLeft) / (vista.scale === 1 ? window.innerWidth : vista.width),
      y: (evento.clientY - vista.offsetTop) / (vista.scale === 1 ? window.innerHeight : vista.height),
      tempo: instante,
      largura: vista.scale === 1 ? window.innerWidth : vista.width,
      altura: vista.scale === 1 ? window.innerHeight : vista.height,
      pageX: vista.pageLeft,
      pageY: vista.pageTop,
      clientWidth: vista.width,
      clientHeight: vista.height,
      scale: vista.scale,
    } : null;
    globalThis.__analisadorRegistarClique(JSON.stringify({
      elemento: elemento.localName,
      etiqueta: etiqueta.trim().replace(/\s+/g, " ").slice(0, 140),
      titulo: document.title.slice(0, 140),
      url: location.href,
      teclado: evento.detail === 0,
      instante,
      ponto,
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
    instante: Number.isFinite(dados.instante) ? dados.instante : Date.now(),
    rota: enderecoSemConsulta(dados.url, true) || captura.rota,
    titulo: dados.titulo,
    elemento: dados.elemento,
    etiqueta: dados.etiqueta,
    teclado: dados.teclado,
  };
  captura.cliques.push(clique);
  if (captura.cliques.length > MAX_CLIQUES) captura.cliques.shift();

  captura.quadroDoClique = null;
  const posicao = dados.ponto;
  if (!posicao || ![posicao.x, posicao.y].every(valor => Number.isFinite(valor) && valor >= 0 && valor <= 1)) return;
  const ponto = {
    ...posicao, id: clique.id, instante: clique.instante, rota: clique.rota,
    loader: captura.loaderPrincipal, navegacao: captura.navegacao,
  };
  captura.pontosCliques.push(ponto);
  if (captura.pontosCliques.length > MAX_CLIQUES) captura.pontosCliques.shift();

  const quadro = captura.quadroVisivel;
  if (quadro && quadro.rota === ponto.rota && quadro.loader === ponto.loader &&
      quadro.navegacao === ponto.navegacao && quadro.instante <= ponto.tempo &&
      quadroCorrespondeAoClique(quadro, ponto)) {
    const pontos = captura.pontosCliques.filter(anterior => anterior.rota === ponto.rota &&
      anterior.loader === ponto.loader && anterior.navegacao === ponto.navegacao &&
      ponto.instante - anterior.instante <= INTERVALO_CLIQUE_MS &&
      quadroCorrespondeAoClique(quadro, anterior)).slice(-MAX_MARCADORES_PRINT);
    captura.quadroDoClique = { data: quadro.data, rota: ponto.rota, cliqueId: ponto.id, pontos };
  }
}

async function iniciarQuadros(alvo) {
  await chrome.debugger.sendCommand(alvo, "Page.startScreencast", {
    format: "jpeg", quality: 55, maxWidth: 1280, maxHeight: 900, everyNthFrame: 1,
  }).catch(() => {});
}

function guardarQuadro(alvo, captura, quadro) {
  void chrome.debugger.sendCommand(alvo, "Page.screencastFrameAck", { sessionId: quadro.sessionId }).catch(() => {});
  if (captura.fase !== "capturando") return;
  const instante = quadro.metadata.timestamp * 1000;
  if (!Number.isFinite(instante) || instante < (captura.navegacao?.instante ?? 0)) return;
  captura.quadroVisivel = quadro.data && quadro.data.length <= MAX_IMAGEM_BASE64 ? {
    data: quadro.data, instante, vista: quadro.metadata, rota: captura.rota,
    loader: captura.loaderPrincipal, navegacao: captura.navegacao,
  } : null;
}

function quadroCorrespondeAoClique(quadro, ponto) {
  const vista = quadro.vista;
  const proporcao = (vista.deviceWidth / vista.deviceHeight) / (ponto.largura / ponto.altura);
  return vista.offsetTop === 0 && Math.abs(proporcao - 1) <= 0.035 &&
    Math.abs(vista.pageScaleFactor - ponto.scale) <= 0.01 &&
    Math.abs(vista.scrollOffsetX - ponto.pageX) <= 1 &&
    Math.abs(vista.scrollOffsetY - ponto.pageY) <= 1;
}

function mesmaAreaVisivel(ponto, vista) {
  if (!vista || Math.abs(ponto.scale - vista.scale) > 0.01) return false;
  return ["pageX", "pageY", "clientWidth", "clientHeight"]
    .every(campo => Math.abs(ponto[campo] - vista[campo]) <= 1);
}

function desenharMarcadores(contexto, largura, altura, pontos) {
  const raio = Math.max(11, Math.min(largura, altura) * 0.024);
  const marcas = [];
  for (const ponto of pontos) {
    const x = ponto.x * largura;
    const y = ponto.y * altura;
    const proxima = marcas.find(marca => Math.hypot(marca.x - x, marca.y - y) < 4);
    if (proxima) {
      proxima.ids.push(ponto.id);
    } else {
      marcas.push({ x, y, ids: [ponto.id] });
    }
  }

  contexto.lineWidth = Math.max(3, raio * 0.2);
  contexto.font = `bold ${Math.max(13, raio * 0.9)}px sans-serif`;
  contexto.textAlign = "center";
  contexto.textBaseline = "middle";
  for (const { x, y, ids } of marcas) {
    contexto.beginPath();
    contexto.arc(x, y, raio, 0, Math.PI * 2);
    contexto.strokeStyle = "#fff";
    contexto.lineWidth += 2;
    contexto.stroke();
    contexto.strokeStyle = "#dc2626";
    contexto.lineWidth -= 2;
    contexto.stroke();

    const etiqueta = ids.join(", ");
    const comprimento = contexto.measureText(etiqueta).width + raio;
    const direita = x + raio * 0.75;
    const esquerda = x - raio * 0.75 - comprimento;
    const margem = 2;
    const posX = Math.max(margem, Math.min(largura - comprimento - margem,
      direita + comprimento <= largura ? direita : esquerda));
    const posY = Math.max(margem, Math.min(altura - raio * 1.3 - margem, y - raio * 1.65));
    contexto.fillStyle = "#b91c1c";
    contexto.fillRect(posX, posY, comprimento, raio * 1.3);
    contexto.fillStyle = "#fff";
    contexto.fillText(etiqueta, posX + comprimento / 2, posY + raio * 0.65);
  }
}

async function prepararPrint(data, pontos = []) {
  if (!pontos.length && data.length <= MAX_IMAGEM_BASE64) return data;
  const bytes = Uint8Array.from(atob(data), caractere => caractere.charCodeAt(0));
  const imagem = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
  try {
    for (const larguraMaxima of [1280, 800]) {
      const escala = Math.min(1, larguraMaxima / Math.max(imagem.width, imagem.height));
      const tela = new OffscreenCanvas(
        Math.max(1, Math.round(imagem.width * escala)),
        Math.max(1, Math.round(imagem.height * escala)),
      );
      const contexto = tela.getContext("2d");
      contexto.drawImage(imagem, 0, 0, tela.width, tela.height);
      if (pontos.length) desenharMarcadores(contexto, tela.width, tela.height, pontos);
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

async function obterPrintComMarcadores(captura, erro) {
  const alvo = { tabId: captura.tabId };
  const { navegacao, loaderPrincipal } = captura;
  const cliquesRecentes = captura.pontosCliques.filter(ponto =>
    ponto.rota === erro.rota && ponto.navegacao === navegacao && ponto.loader === loaderPrincipal &&
    erro.primeiro - ponto.instante <= INTERVALO_CLIQUE_MS);
  const metricas = cliquesRecentes.length
    ? chrome.debugger.sendCommand(alvo, "Page.getLayoutMetrics").catch(() => null)
    : null;
  const promessaDaImagem = capturarImagem(alvo);
  const [dados, estado] = await Promise.all([promessaDaImagem, metricas]);

  const mesmaTela = captura.navegacao === navegacao && captura.loaderPrincipal === loaderPrincipal;
  const pontos = mesmaTela ? cliquesRecentes.filter(ponto => mesmaAreaVisivel(ponto, estado?.cssVisualViewport))
    .slice(-MAX_MARCADORES_PRINT) : [];
  if (pontos.length) {
    try {
      return { data: await prepararPrint(dados, pontos), marcado: true };
    } catch {
      // Preserva a imagem se o navegador não conseguir aplicar as marcações.
    }
  }
  return { data: await prepararPrint(dados), marcado: false };
}

async function obterEvidencias(captura, erro) {
  const quadro = captura.quadroDoClique;
  const telaDoErro = await obterPrintComMarcadores(captura, erro).catch(falha => ({ falha }));
  if (telaDoErro.marcado || !quadro || quadro.cliqueId !== erro.clique?.id) return telaDoErro;
  try {
    const data = await prepararPrint(quadro.data, quadro.pontos);
    return { ...telaDoErro, origem: { data, rota: quadro.rota, cliqueId: quadro.cliqueId } };
  } catch {
    return telaDoErro;
  }
}

function guardarPrint(captura, chave, data) {
  if (captura.caracteresPrint + data.length > ORCAMENTO_IMAGENS_BASE64) return false;
  captura.prints[chave] = data;
  captura.caracteresPrint += data.length;
  return true;
}

function pedirPrint(captura, erro) {
  if (captura.caracteresPrint >= ORCAMENTO_IMAGENS_BASE64) {
    erro.print = "limite";
    return;
  }
  if (captura.tarefasPrint.size >= MAX_PRINTS_PENDENTES) {
    erro.print = "indisponível";
    erro.detalhePrint = "Várias ocorrências foram registadas ao mesmo tempo. O diagnóstico foi preservado.";
    return;
  }
  erro.print = "pendente";
  let timer;
  const limite = new Promise((_, rejeitar) => {
    timer = setTimeout(() => rejeitar(new Error("O navegador excedeu o tempo de captura da imagem.")), TEMPO_LIMITE_PRINT_MS);
  });

  const tarefa = Promise.race([
    obterEvidencias(captura, erro),
    limite,
  ]).then(({ data, marcado, origem, falha }) => {
    if (origem) {
      const chave = `clique-${origem.cliqueId}`;
      if (captura.prints[chave] || guardarPrint(captura, chave, origem.data)) {
        erro.printOrigem = { rota: origem.rota, cliqueId: origem.cliqueId };
      }
    }
    if (falha) throw falha;
    if (guardarPrint(captura, erro.id, data)) {
      erro.print = "incluído";
      erro.printMarcado = marcado;
    } else {
      erro.print = "limite";
    }
  }).catch(erroCaptura => {
    erro.print = "indisponível";
    erro.detalhePrint = String(erroCaptura.message || erroCaptura).slice(0, 250);
  }).finally(() => {
    clearTimeout(timer);
    captura.tarefasPrint.delete(tarefa);
  });

  captura.tarefasPrint.add(tarefa);
}
