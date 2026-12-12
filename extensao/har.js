const LIMITE_ENTRADAS_HAR = 500;

function criarCapturaHar() {
  return { entradas: [], pendentes: new WeakMap(), omitidas: 0 };
}

function duracaoHar(inicio, fim) {
  return Number.isFinite(fim) && Number.isFinite(inicio)
    ? Math.max(0, Math.round((fim - inicio) * 1000)) : 0;
}

function preencherRespostaHar(pedido, resposta, instante) {
  pedido.cabecalhosEm = instante;
  const { status, protocol, mimeType } = resposta;
  const versao = /^(?:HTTP\/\d(?:\.\d)?|h[23])$/i.test(protocol) ? protocol : "";
  pedido.entrada.request.httpVersion = versao;
  Object.assign(pedido.entrada.response, {
    status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0,
    httpVersion: versao,
    content: {
      size: -1,
      mimeType: /^[\w.+-]{1,63}\/[\w.+-]{1,127}$/.test(mimeType) ? mimeType : "",
    },
  });
}

function tratarEventoHar(har, contexto, metodo, dados) {
  let pedidos = har.pendentes.get(contexto);
  const atual = pedidos?.get(dados.requestId);
  if (metodo === "Network.requestWillBeSent") {
    const url = enderecoSemConsulta(dados.request?.url);
    if (atual) {
      pedidos.delete(dados.requestId);
      if (dados.redirectResponse) {
        preencherRespostaHar(atual, dados.redirectResponse, dados.timestamp);
        atual.entrada.response.redirectURL = url;
        atual.fim = dados.timestamp;
        atual.estado = "redirecionado";
      }
    }
    const inicioReal = new Date(dados.wallTime * 1000);
    if (!url || !Number.isFinite(inicioReal.valueOf())) return;
    if (har.entradas.length >= LIMITE_ENTRADAS_HAR) {
      har.omitidas++;
      return;
    }
    if (!pedidos) har.pendentes.set(contexto, pedidos = new Map());
    const semDetalhes = { headers: [], cookies: [], headersSize: -1, bodySize: -1 };
    const entrada = {
      startedDateTime: inicioReal.toISOString(),
      request: {
        ...semDetalhes, url, method: /^[A-Z-]{1,24}$/.test(dados.request.method) ? dados.request.method : "",
        httpVersion: "", queryString: [],
      },
      response: {
        ...semDetalhes, status: 0, statusText: "", httpVersion: "", redirectURL: "",
        content: { size: -1, mimeType: "" },
      },
      cache: {},
    };
    const pedido = { entrada, inicio: dados.timestamp, estado: "incompleto" };
    pedidos.set(dados.requestId, pedido);
    har.entradas.push(pedido);
  } else if (atual && metodo === "Network.responseReceived") {
    preencherRespostaHar(atual, dados.response, dados.timestamp);
  } else if (atual && (metodo === "Network.loadingFinished" || metodo === "Network.loadingFailed")) {
    pedidos.delete(dados.requestId);
    atual.fim = dados.timestamp;
    atual.estado = metodo === "Network.loadingFinished" ? "concluido" : dados.canceled ? "cancelado" : "falhou";
  }
}

function montarHar(captura) {
  const { har } = captura;
  if (!har) return null;
  const entradas = har.entradas.map(({ entrada, inicio, cabecalhosEm, fim, estado }) => {
    const tempo = duracaoHar(inicio, fim ?? cabecalhosEm);
    const espera = Math.min(tempo, duracaoHar(inicio, cabecalhosEm ?? fim));
    return {
      ...entrada, time: tempo, timings: { send: 0, wait: espera, receive: tempo - espera },
      _estado: estado,
    };
  });
  return { log: {
    version: "1.2",
    creator: { name: "Analisador de Logs", version: chrome.runtime.getManifest().version },
    comment: "Metadados HTTP/HTTPS observados; sem cabeçalhos, cookies, parâmetros de URL ou corpos. Tempos aproximados dos eventos do navegador; a fase de envio não é medida.",
    entries: entradas,
    _requisicoesOmitidas: har.omitidas,
  } };
}
