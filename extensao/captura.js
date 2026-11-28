importScripts("diagnostico.js", "evidencias.js");

const capturas = new Map();
const DURACAO_MS = 10000;
const MAX_ERROS = 100;

function registrar(captura, tipo, mensagem, detalhes) {
  const instante = Date.now();
  const texto = String(mensagem).slice(0, 1600);
  const { rota, navegacao } = contextoDaRota(captura, instante);
  const transicao = navegacao && [navegacao.tipo, navegacao.de, navegacao.para, navegacao.instante];
  const ultimoClique = captura.cliques.at(-1);
  const clique = ultimoClique && instante - ultimoClique.instante <= INTERVALO_CLIQUE_MS ? ultimoClique : null;
  const chave = JSON.stringify([tipo, texto, detalhes, rota, transicao, clique?.id]);
  const existente = captura.erros.get(chave);
  if (existente) {
    existente.total++;
    existente.ultimo = instante;
  } else if (captura.erros.size < MAX_ERROS) {
    const erro = {
      id: captura.erros.size + 1, tipo, texto, rota, navegacao, clique,
      primeiro: instante, ultimo: instante, total: 1, ...detalhes,
    };
    captura.erros.set(chave, erro);
    pedirPrint(captura, erro);
  } else {
    captura.omitidos++;
  }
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
    omitidos: captura.omitidos,
    erros: [...captura.erros.values()],
  };
}

function relatorioDaCaptura(captura) {
  return { ...estadoDaCaptura(captura), cliques: captura.cliques, prints: captura.prints };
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
  captura.fase = "concluida";
  if (capturas.get(tabId) !== captura) return;
  try {
    await chrome.storage.session.set({ [String(tabId)]: relatorioDaCaptura(captura) });
  } catch (erro) {
    console.warn("Não foi possível preservar o resultado da captura.", erro);
  }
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
    tarefasPrint: [],
    erros: new Map(),
    requisicoes: new Map(),
    omitidos: 0,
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
    for (const dominio of ["Runtime", "Log", "Network", "Page"]) {
      await chrome.debugger.sendCommand(alvo, dominio + ".enable");
    }
    const { frameTree } = await chrome.debugger.sendCommand(alvo, "Page.getFrameTree");
    const frame = frameTree.frame;
    captura.framePrincipal = frame.id;
    captura.loaderPrincipal = frame.loaderId;
    captura.rota = enderecoSemConsulta(frame.url + (frame.urlFragment ?? ""), true) || captura.rota;
    captura.rotaInicial = captura.rota;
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
  if (captura.fase !== "capturando" || !captura.coletando) return;

  if (metodo === "Runtime.bindingCalled" && dados.name === BINDING_CLIQUE) {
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
  } else if (metodo === "Network.requestWillBeSent") {
    acompanharRequisicao(captura, dados);
  } else if (metodo === "Runtime.exceptionThrown") {
    const erro = dados.exceptionDetails;
    const quadro = erro.stackTrace?.callFrames?.[0];
    registrar(captura, "Exceção JavaScript", erro.exception?.description?.split("\n")[0] || erro.text, {
      origem: localDoCodigo(erro) || localDoCodigo(quadro),
      funcao: quadro?.functionName?.slice(0, 160),
      diagnostico: "A página lançou uma exceção JavaScript. O ficheiro e a linha indicam onde ela se manifestou.",
    });
  } else if (metodo === "Runtime.consoleAPICalled" && ["error", "assert"].includes(dados.type)) {
    const texto = dados.args.map(arg => arg.description ?? arg.value ?? arg.type).join(" ");
    const quadro = dados.stackTrace?.callFrames?.[0];
    registrar(captura, "Console", texto || "Erro sem mensagem", {
      origem: localDoCodigo(quadro),
      funcao: quadro?.functionName?.slice(0, 160),
      diagnostico: "O código da página registou esta mensagem como erro. A localização indica quem escreveu no console.",
    });
  } else if (metodo === "Log.entryAdded" && dados.entry.level === "error" && dados.entry.source !== "network") {
    const entrada = dados.entry;
    registrar(captura, "Navegador", entrada.text, {
      origem: localDoCodigo(entrada),
      diagnostico: `O navegador registou um erro na categoria ${entrada.source}.`,
    });
  } else if (metodo === "Network.responseReceived" && dados.response.status >= 400) {
    registrar(captura, dados.response.status >= 500 ? "Erro HTTP" : "Aviso HTTP", `HTTP ${dados.response.status}`, {
      ...contextoDaRequisicao(captura, dados, dados.response.url),
      diagnostico: diagnosticoHttp(dados.response),
    });
  } else if (metodo === "Network.loadingFailed" || metodo === "Network.loadingFinished") {
    if (metodo === "Network.loadingFailed" && !dados.canceled) {
      registrar(captura, "Falha de rede", dados.errorText || "Requisição interrompida", {
        ...contextoDaRequisicao(captura, dados),
        diagnostico: diagnosticoRede(dados),
      });
    }
    captura.requisicoes.delete(dados.requestId);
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
            const { cliques, ...estado } = relatorio;
            responder(estado);
          }
        },
        () => responder(null),
      );
      return true;
    }
  }
});
