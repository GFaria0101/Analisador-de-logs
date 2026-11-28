const NOME_CONTEXTO = {
  iframe: "Iframe",
  worker: "Web worker",
  shared_worker: "Shared worker",
  service_worker: "Service worker",
  worklet: "Worklet",
  auction_worklet: "Worklet",
};
const FILTRO_CONTEXTOS = [...Object.keys(NOME_CONTEXTO).map(tipo => ({ type: tipo })), { exclude: true }];

async function acompanharContextos(alvo, captura) {
  try {
    await chrome.debugger.sendCommand(alvo, "Target.setAutoAttach", {
      autoAttach: true, flatten: true, waitForDebuggerOnStart: true, filter: FILTRO_CONTEXTOS,
    });
  } catch {
    if (!alvo.sessionId) {
      captura.avisoContextos = "O navegador limitou a captura à aba principal e aos frames que ela expõe diretamente.";
    }
  }
}

async function ativarContexto(pai, dados, captura) {
  const alvo = { tabId: pai.tabId, sessionId: dados.sessionId };
  try {
    if (captura.fase !== "capturando") return;
    const info = dados.targetInfo;
    captura.contextos.set(dados.sessionId, {
      nome: NOME_CONTEXTO[info.type] || info.type,
      url: enderecoSemConsulta(info.url),
      execucoes: new Map(),
      frames: new Map(),
      requisicoes: new Map(),
    });
    const dominios = ["Runtime", "Log", "Network"];
    if (info.type === "iframe") dominios.push("Page");
    const resultados = await Promise.allSettled(dominios.map(dominio =>
      chrome.debugger.sendCommand(alvo, dominio + ".enable")));
    if (resultados.slice(0, 3).some(resultado => resultado.status === "rejected")) {
      captura.avisoDominios = "Alguns contextos tiveram acesso parcial ao Console ou à rede.";
    }
    await acompanharContextos(alvo, captura);
  } finally {
    if (dados.waitingForDebugger) {
      await chrome.debugger.sendCommand(alvo, "Runtime.runIfWaitingForDebugger").catch(() =>
        chrome.debugger.sendCommand(pai, "Target.detachFromTarget", { sessionId: dados.sessionId }).catch(() => {}));
    }
  }
}

function informarContexto(captura, contexto, dados) {
  const frameId = dados.frameId ?? contexto.execucoes.get(dados.executionContextId);
  const iframe = frameId && frameId !== captura.framePrincipal ? contexto.frames.get(frameId) : "";
  return {
    contexto: contexto.nome || (frameId && frameId !== captura.framePrincipal ? "Iframe" : "Aba principal"),
    enderecoContexto: iframe || contexto.url,
  };
}

function guardarArvoreDeFrames(contexto, arvore) {
  contexto.frames.set(arvore.frame.id, enderecoSemConsulta(arvore.frame.url));
  for (const filho of arvore.childFrames ?? []) guardarArvoreDeFrames(contexto, filho);
}
