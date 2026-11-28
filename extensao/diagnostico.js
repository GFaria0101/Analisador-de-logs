const JANELA_NAVEGACAO_MS = 5000;
const MAX_REQUISICOES = 500;

function enderecoSemConsulta(valor, incluirRotaHash = false) {
  try {
    const url = new URL(valor);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    const rotaHash = incluirRotaHash && /^#!?\//.test(url.hash)
      ? url.hash.split("?")[0] : "";
    return (url.origin + url.pathname + rotaHash).slice(0, 800);
  } catch {
    return "";
  }
}

function mudarRota(captura, url, tipo, forcar = false) {
  const rota = enderecoSemConsulta(url, true);
  if (!rota || (!forcar && rota === captura.rota)) return;
  captura.navegacao = { tipo, de: captura.rota, para: rota, instante: Date.now() };
  captura.rota = rota;
}

function contextoDaRota(captura, instante) {
  const mudanca = captura.navegacao;
  const intervalo = mudanca ? instante - mudanca.instante : Infinity;
  return {
    rota: captura.rota,
    navegacao: intervalo >= 0 && intervalo <= JANELA_NAVEGACAO_MS
      ? { ...mudanca, intervalo } : null,
  };
}

function localDoCodigo(quadro) {
  const url = enderecoSemConsulta(quadro?.url);
  if (!url) return "";
  const linha = Number.isInteger(quadro.lineNumber) ? `:${quadro.lineNumber + 1}` : "";
  const coluna = linha && Number.isInteger(quadro.columnNumber) ? `:${quadro.columnNumber + 1}` : "";
  return url + linha + coluna;
}

function diagnosticoHttp(resposta) {
  const explicacoes = {
    400: "O endpoint respondeu que a requisição é inválida.",
    401: "O endpoint exigiu autenticação válida.",
    403: "O endpoint recusou o acesso.",
    404: "O endpoint respondeu que o recurso não foi encontrado.",
    408: "O endpoint respondeu que o tempo para receber a requisição expirou.",
    409: "O endpoint informou um conflito com o estado do recurso.",
    422: "O endpoint recebeu a requisição, mas não conseguiu processar os dados.",
    429: "O endpoint informou que o limite de requisições foi excedido.",
    500: "A resposta indica um erro interno. Consulte os logs do serviço que atendeu a requisição.",
    502: "A resposta indica uma falha entre o gateway e o serviço de destino.",
    503: "A resposta indica que o serviço está indisponível.",
    504: "A resposta indica que o gateway não recebeu resposta do serviço de destino a tempo.",
  };
  const detalhe = explicacoes[resposta.status] ?? (resposta.status >= 500
    ? "A resposta indica uma falha do serviço ou da infraestrutura que atendeu a requisição."
    : "A resposta indica que a requisição não pôde ser atendida.");
  if (resposta.fromServiceWorker) {
    return "Resposta entregue pelo service worker; pode ter sido gerada pelo próprio navegador.";
  }
  return resposta.fromDiskCache ? `${detalhe} A resposta foi lida do cache.` : detalhe;
}

function diagnosticoRede(dados) {
  if (dados.corsErrorStatus) {
    return `O navegador bloqueou a requisição por CORS (${dados.corsErrorStatus.corsError}).`;
  }
  if (dados.blockedReason) {
    return `O navegador bloqueou a requisição (${dados.blockedReason}).`;
  }
  const erro = dados.errorText ?? "";
  if (/NAME_NOT_RESOLVED|DNS_/.test(erro)) return "Falhou a resolução DNS do endereço.";
  if (/CERT_|SSL_|TLS_/.test(erro)) return "Falhou a validação do certificado ou a conexão TLS.";
  if (/TIMED_OUT/.test(erro)) return "A requisição excedeu o tempo de espera sem uma resposta disponível.";
  if (/CONNECTION_REFUSED/.test(erro)) return "O destino recusou a conexão.";
  if (/INTERNET_DISCONNECTED/.test(erro)) return "O navegador informou que está sem conexão à internet.";
  return "A requisição falhou no navegador antes de terminar.";
}

function contextoDaRequisicao(captura, contexto, dados, endereco) {
  const pedido = contexto.requisicoes.get(dados.requestId);
  const tipo = pedido?.tipo ?? dados.type;
  const url = enderecoSemConsulta(endereco) || pedido?.url;
  const frameId = pedido?.frameId ?? dados.frameId;
  const documento = tipo === "Document" && frameId === captura.framePrincipal;
  return {
    ...informarContexto(captura, contexto, { frameId }),
    origem: [pedido?.metodo, url].filter(Boolean).join(" "),
    recurso: documento ? "Documento principal da tela" : tipo,
    telaDaRequisicao: documento ? "" : pedido?.rota,
  };
}

function acompanharRequisicao(captura, contexto, dados) {
  const pedidos = contexto.requisicoes;
  pedidos.delete(dados.requestId);
  if (pedidos.size >= MAX_REQUISICOES) pedidos.delete(pedidos.keys().next().value);
  pedidos.set(dados.requestId, {
    metodo: dados.request?.method,
    url: enderecoSemConsulta(dados.request?.url ?? dados.url),
    tipo: dados.type,
    frameId: dados.frameId,
    rota: captura.rota,
  });
}
