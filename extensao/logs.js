function argumentoConsole(arg) {
  if (arg.value !== undefined) return String(arg.value);
  if (arg.unserializableValue) return arg.unserializableValue;
  if (arg.preview?.properties?.length) {
    const itens = arg.preview.properties.map(prop => `${prop.name}: ${prop.value ?? prop.type}`);
    if (arg.preview.overflow) itens.push("…");
    return `${arg.description || arg.type} { ${itens.join(", ")} }`;
  }
  return arg.description || arg.type;
}

function locaisDaPilha(pilha) {
  return pilha?.callFrames?.slice(0, 10).map(quadro => {
    const local = localDoCodigo(quadro);
    return [quadro.functionName?.slice(0, 160), local].filter(Boolean).join(" · ");
  }).filter(Boolean).join("\n");
}

function tratarLog(captura, contexto, metodo, dados) {
  if (metodo === "Runtime.exceptionThrown") {
    const erro = dados.exceptionDetails;
    const quadro = erro.stackTrace?.callFrames?.[0];
    registrar(captura, "Exceção JavaScript", erro.exception?.description?.split("\n")[0] || erro.text, {
      ...informarContexto(captura, contexto, erro),
      origem: localDoCodigo(erro) || localDoCodigo(quadro),
      funcao: quadro?.functionName?.slice(0, 160),
      pilha: locaisDaPilha(erro.stackTrace),
      diagnostico: "O código lançou uma exceção JavaScript. O ficheiro e a linha indicam onde ela se manifestou.",
    }, dados.timestamp);
  } else if (metodo === "Runtime.consoleAPICalled" && ["error", "assert"].includes(dados.type)) {
    const texto = dados.args.map(argumentoConsole).join(" ");
    const quadro = dados.stackTrace?.callFrames?.[0];
    registrar(captura, dados.type === "assert" ? "Asserção" : "Console", texto || "Erro sem mensagem", {
      ...informarContexto(captura, contexto, dados),
      origem: localDoCodigo(quadro),
      funcao: quadro?.functionName?.slice(0, 160),
      pilha: locaisDaPilha(dados.stackTrace),
      diagnostico: "Esta mensagem foi registada no Console pelo código JavaScript.",
    }, dados.timestamp);
  } else if (metodo === "Log.entryAdded" && dados.entry.level === "error") {
    const entrada = dados.entry;
    registrar(captura, "Navegador", entrada.text, {
      ...informarContexto(captura, contexto, entrada),
      origem: localDoCodigo(entrada) || localDoCodigo(entrada.stackTrace?.callFrames?.[0]),
      pilha: locaisDaPilha(entrada.stackTrace),
      diagnostico: `O navegador registou um erro na categoria ${entrada.source}.`,
    }, entrada.timestamp);
  } else if (metodo === "Network.requestWillBeSent" || metodo === "Network.webSocketCreated") {
    acompanharRequisicao(captura, contexto, dados);
  } else if (metodo === "Network.responseReceived" && dados.response.status >= 400) {
    registrar(captura, dados.response.status >= 500 ? "Erro HTTP" : "Aviso HTTP", `HTTP ${dados.response.status}`, {
      ...contextoDaRequisicao(captura, contexto, dados, dados.response.url),
      diagnostico: diagnosticoHttp(dados.response),
    });
  } else if (metodo === "Network.webSocketFrameError") {
    registrar(captura, "Falha de WebSocket", dados.errorMessage, {
      ...contextoDaRequisicao(captura, contexto, { ...dados, type: "WebSocket" }),
      diagnostico: "O navegador registou um erro na comunicação WebSocket.",
    });
  } else if (["Network.loadingFailed", "Network.loadingFinished", "Network.webSocketClosed"].includes(metodo)) {
    if (metodo === "Network.loadingFailed" && !dados.canceled) {
      registrar(captura, "Falha de rede", dados.errorText || "Requisição interrompida", {
        ...contextoDaRequisicao(captura, contexto, dados),
        diagnostico: diagnosticoRede(dados),
      });
    }
    contexto.requisicoes.delete(dados.requestId);
  }
}
