importScripts("diagnostico.js", "evidencias.js", "contextos.js", "logs.js", "har.js");

const capturas = new Map();
const DURACAO_MS = 10000;

function registrar(captura, tipo, mensagem, detalhes, horario) {
  const instante = Number.isFinite(horario) && horario >= 0 ? horario : Date.now();
  const anterior = instante < captura.inicio;
  const mensagemCompleta = String(mensagem);
  const texto = mensagemCompleta.length <= 8000 ? mensagemCompleta : mensagemCompleta.slice(0, 8000) + "…";
  const { rota, navegacao } = anterior ? {} : contextoDaRota(captura, instante);
  const transicao = navegacao && [navegacao.tipo, navegacao.de, navegacao.para, navegacao.instante];
  const ultimoClique = captura.cliques.at(-1);
  const intervalo = ultimoClique && instante - ultimoClique.instante;
  const clique = !anterior && ultimoClique && intervalo >= 0 && intervalo <= INTERVALO_CLIQUE_MS ? ultimoClique : null;
  const chave = JSON.stringify([tipo, texto, detalhes, anterior, rota, transicao, clique?.id]);
  const existente = captura.erros.get(chave);
  if (existente) {
    existente.total++;
    existente.primeiro = Math.min(existente.primeiro, instante);
    existente.ultimo = Math.max(existente.ultimo, instante);
    return;
  }
  const erro = {
    id: captura.erros.size + 1, tipo, texto, rota, navegacao, clique, anterior,
    primeiro: instante, ultimo: instante, total: 1, ...detalhes,
  };
  captura.erros.set(chave, erro);
  if (!anterior) pedirPrint(captura, erro);
}

function estadoDaCaptura(captura) {
  return {
    fase: captura.fase,
    inicio: captura.inicio,
    titulo: captura.titulo,
    rotaInicial: captura.rotaInicial,
    totalCliques: captura.totalCliques,
    avisoCliques: captura.avisoCliques,
    falha: captura.falha,
    carregou: captura.carregou,
    rapida: captura.rapida,
    coletando: captura.coletando,
    avisoContextos: captura.avisoContextos,
    avisoDominios: captura.avisoDominios,
    avisoArmazenamento: captura.avisoArmazenamento,
    erros: [...captura.erros.values()],
  };
}

function relatorioDaCaptura(captura) {
  return { ...estadoDaCaptura(captura), cliques: captura.cliques, prints: captura.prints, har: montarHar(captura) };
}

async function encerrar(tabId, captura, falha = "") {
  if (captura.fase !== "capturando") return;
  clearTimeout(captura.timer);
  captura.fase = "encerrando";
  captura.falha = falha;
  const alvo = { tabId };
  const pendentes = [...captura.tarefasPrint];
  if (captura.conectado) pendentes.push(pararCliques(alvo, captura));
  await Promise.allSettled(pendentes);
  if (captura.conectado) await chrome.debugger.detach(alvo).catch(() => {});
  captura.pontosCliques.length = 0;
  captura.quadroVisivel = null;
  captura.quadroDoClique = null;
  captura.contextos.clear();
  if (capturas.get(tabId) === captura) {
    try {
      const relatorio = { ...relatorioDaCaptura(captura), fase: "concluida" };
      await chrome.storage.session.set({ [String(tabId)]: relatorio });
    } catch (erro) {
      captura.avisoArmazenamento = "O navegador não conseguiu preservar este relatório na sessão. Exporte-o enquanto estiver neste painel.";
      console.warn("Não foi possível preservar o resultado da captura.", erro);
    }
  }
  captura.fase = "concluida";
}

async function iniciar(tabId, rapida) {
  const anterior = capturas.get(tabId);
  if (anterior && anterior.fase !== "concluida") return;
  const captura = {
    fase: "capturando",
    tabId,
    inicio: Date.now(),
    cliques: [],
    pontosCliques: [],
    totalCliques: 0,
    prints: {},
    caracteresPrint: 0,
    tarefasPrint: new Set(),
    erros: new Map(),
    har: criarCapturaHar(),
    contextos: new Map(),
    principal: { execucoes: new Map(), frames: new Map(), requisicoes: new Map() },
    falha: "",
    carregou: false,
    rapida,
    coletando: false,
    conectado: false,
  };
  capturas.set(tabId, captura);
  const alvo = { tabId };
  try {
    const aba = await chrome.tabs.get(tabId);
    if (!enderecoSemConsulta(aba.url)) {
      throw new Error("Abra uma página HTTP ou HTTPS para analisar.");
    }
    try {
      await chrome.debugger.attach(alvo, "1.3");
    } catch (erro) {
      const detalhe = erro.message || String(erro);
      if (/already attached|another debugger/i.test(detalhe)) {
        throw new Error("Outra ferramenta está depurando esta aba. Feche o DevTools (F12) e tente novamente.");
      }
      throw new Error(`O navegador recusou a depuração desta aba. Detalhe: ${detalhe}`);
    }
    captura.conectado = true;
    captura.rota = enderecoSemConsulta(aba.url, true);
    captura.titulo = aba.title?.slice(0, 180);
    await chrome.debugger.sendCommand(alvo, "Page.enable");
    const { frameTree } = await chrome.debugger.sendCommand(alvo, "Page.getFrameTree");
    guardarArvoreDeFrames(captura.principal, frameTree);
    const frame = frameTree.frame;
    captura.framePrincipal = frame.id;
    captura.loaderPrincipal = frame.loaderId;
    captura.rota = enderecoSemConsulta(frame.url + (frame.urlFragment ?? ""), true) || captura.rota;
    captura.rotaInicial = captura.rota;
    captura.recebendo = true;
    await Promise.all([
      ...["Runtime", "Log", "Network"].map(dominio => chrome.debugger.sendCommand(alvo, dominio + ".enable")),
      acompanharContextos(alvo, captura),
    ]);
    try {
      await iniciarCliques(alvo, captura);
    } catch {
      captura.avisoCliques = "O navegador não conseguiu ativar o registo de cliques nesta aba.";
    }
    await iniciarQuadros(alvo);
    if (captura.fase !== "capturando") return;
    captura.coletando = true;
    if (rapida) {
      mudarRota(captura, aba.url, "Recarregamento da página", true);
      captura.timer = setTimeout(() => void encerrar(tabId, captura), DURACAO_MS);
      await chrome.tabs.reload(tabId);
    }
  } catch (erro) {
    await encerrar(tabId, captura, erro.message || "Não foi possível iniciar a captura.");
  }
}

chrome.debugger.onEvent.addListener((alvo, metodo, dados) => {
  const captura = capturas.get(alvo.tabId);
  if (!captura) return;
  if (metodo === "Page.screencastFrame") {
    guardarQuadro(alvo, captura, dados);
    return;
  }
  if (metodo === "Target.attachedToTarget") {
    void ativarContexto(alvo, dados, captura);
    return;
  }
  if (metodo === "Target.detachedFromTarget") {
    captura.contextos.delete(dados.sessionId);
    return;
  }
  if (captura.fase !== "capturando" || !captura.recebendo) return;
  const contexto = alvo.sessionId ? captura.contextos.get(alvo.sessionId) : captura.principal;
  if (!contexto) return;

  if (metodo === "Runtime.executionContextCreated") {
    contexto.execucoes.set(dados.context.id, dados.context.auxData?.frameId);
  } else if (metodo === "Runtime.executionContextDestroyed") {
    contexto.execucoes.delete(dados.executionContextId);
  } else if (metodo === "Runtime.executionContextsCleared") {
    contexto.execucoes.clear();
  } else if (metodo === "Page.frameDetached") {
    contexto.frames.delete(dados.frameId);
  } else if (metodo === "Page.frameNavigated" && (alvo.sessionId || dados.frame.parentId)) {
    contexto.frames.set(dados.frame.id, enderecoSemConsulta(dados.frame.url));
  } else if (metodo === "Runtime.bindingCalled" && !alvo.sessionId && dados.name === BINDING_CLIQUE) {
    guardarClique(captura, dados.payload);
  } else if (metodo === "Page.frameNavigated" && !dados.frame.parentId) {
    const frame = dados.frame;
    captura.framePrincipal = frame.id;
    const url = frame.url + (frame.urlFragment ?? "");
    const mesmaRota = enderecoSemConsulta(url, true) === captura.rota;
    const novoDocumento = frame.loaderId !== captura.loaderPrincipal;
    const recargaRapidaEmCurso = captura.rapida && !captura.carregou;
    captura.loaderPrincipal = frame.loaderId;
    if (!mesmaRota) {
      mudarRota(captura, url, "Carregamento de página");
    } else if (novoDocumento && !recargaRapidaEmCurso) {
      mudarRota(captura, url, "Novo carregamento da mesma rota", true);
    }
  } else if (metodo === "Page.navigatedWithinDocument" && dados.frameId === captura.framePrincipal) {
    mudarRota(captura, dados.url, "Mudança de rota na aplicação");
  } else {
    if (metodo.startsWith("Network.")) tratarEventoHar(captura.har, contexto, metodo, dados);
    tratarLog(captura, contexto, metodo, dados);
  }
});

chrome.debugger.onDetach.addListener(({ tabId }) => {
  const captura = capturas.get(tabId);
  if (captura?.fase === "capturando") {
    captura.conectado = false;
    void encerrar(tabId, captura, "A conexão com a aba foi encerrada. Os resultados são parciais.");
  }
});

chrome.tabs.onUpdated.addListener((tabId, alteracao) => {
  const captura = capturas.get(tabId);
  if (captura?.rapida && captura.coletando && alteracao.status === "complete") captura.carregou = true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  clearTimeout(capturas.get(tabId)?.timer);
  capturas.delete(tabId);
  void chrome.storage.session.remove(String(tabId)).catch(() => {});
});

chrome.runtime.onMessage.addListener((mensagem, remetente, responder) => {
  if (remetente.url !== chrome.runtime.getURL("painel.html") || !Number.isInteger(mensagem.tabId)) return;
  const { tabId } = mensagem;
  if (mensagem.acao === "iniciar") {
    void iniciar(tabId, mensagem.rapida === true);
    responder(true);
  } else if (mensagem.acao === "parar") {
    const captura = capturas.get(tabId);
    if (captura?.coletando) void encerrar(tabId, captura);
    responder(true);
  } else if (mensagem.acao === "estado" || mensagem.acao === "exportar") {
    const exportar = mensagem.acao === "exportar";
    const captura = capturas.get(tabId);
    if (captura) {
      if (exportar) {
        responder(relatorioDaCaptura(captura));
      } else {
        const estado = estadoDaCaptura(captura);
        if (captura.fase === "concluida") estado.prints = captura.prints;
        responder(estado);
      }
    } else {
      const chave = String(tabId);
      chrome.storage.session.get(chave).then(
        dados => {
          const relatorio = dados[chave];
          if (!relatorio || exportar) {
            responder(relatorio ?? null);
          } else {
            const { cliques, har, ...estado } = relatorio;
            responder(estado);
          }
        },
        () => responder(null),
      );
      return true;
    }
  }
});
