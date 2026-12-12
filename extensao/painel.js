const site = document.querySelector("#site");
const botao = document.querySelector("#iniciar");
const rapida = document.querySelector("#rapida");
const parar = document.querySelector("#parar");
const exportar = document.querySelector("#exportar");
const baixarSomenteHar = document.querySelector("#baixar-har");
const estado = document.querySelector("#estado");
const lista = document.querySelector("#resultados");

const hora = new Intl.DateTimeFormat("pt-PT", {
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function descreverNavegacao(navegacao) {
  if (!navegacao) return "";
  const segundos = (navegacao.intervalo / 1000).toLocaleString("pt-PT", { maximumFractionDigits: 1 });
  const percurso = navegacao.de && navegacao.de !== navegacao.para
    ? `${navegacao.de} → ${navegacao.para}` : navegacao.para;
  return `${navegacao.tipo} há ${segundos} s · ${percurso}`;
}

function elemento(tag, texto) {
  const no = document.createElement(tag);
  no.textContent = texto ?? "";
  return no;
}

function descreverClique(clique) {
  const alvo = clique.etiqueta ? `${clique.elemento} “${clique.etiqueta}”` : clique.elemento;
  return `#${clique.id} · ${hora.format(clique.instante)} · ${alvo} · ${clique.rota}`;
}

function anexarPrint(item, imagem, legenda) {
  if (!imagem || !/^[a-z0-9+/]+={0,2}$/i.test(imagem)) return;
  const figura = document.createElement("figure");
  const print = document.createElement("img");
  print.src = "data:image/jpeg;base64," + imagem;
  print.alt = legenda;
  figura.append(print, elemento("figcaption", legenda));
  item.append(figura);
}

function montarOcorrencia(erro, prints) {
  const item = document.createElement("li");
  const titulo = erro.total > 1 ? `${erro.tipo} (${erro.total}×)` : erro.tipo;
  item.append(elemento("strong", titulo), elemento("span", erro.texto));
  const campos = [
    ["Diagnóstico", erro.diagnostico],
    ["Contexto", [erro.contexto, erro.enderecoContexto].filter(Boolean).join(" · ")],
    ["Registo", erro.anterior ? "Anterior à captura, recuperado do navegador" : ""],
    ["Tela no momento do erro", erro.rota],
    ["Navegação recente", descreverNavegacao(erro.navegacao)],
    ["Último clique observado", erro.clique && descreverClique(erro.clique)],
    ["Local", erro.origem],
    ["Função", erro.funcao],
    ["Pilha JavaScript", erro.pilha],
    ["Recurso solicitado", erro.recurso],
    ["Tela que iniciou a requisição", erro.telaDaRequisicao !== erro.rota ? erro.telaDaRequisicao : ""],
    ["Horário", erro.primeiro && (erro.total > 1
      ? `${hora.format(erro.primeiro)}–${hora.format(erro.ultimo)}` : hora.format(erro.primeiro))],
    ["Imagem da tela", ({
      "incluído": "",
      "pendente": "A capturar automaticamente…",
      "indisponível": erro.detalhePrint || "O navegador não disponibilizou a imagem.",
      "limite": "A captura atingiu o limite de imagens",
    })[erro.print]],
  ];
  const contexto = document.createElement("dl");
  for (const [rotulo, valor] of campos) {
    if (valor) contexto.append(elemento("dt", rotulo), elemento("dd", valor));
  }
  item.append(contexto);
  if (erro.printOrigem) {
    anexarPrint(item, prints?.[`clique-${erro.printOrigem.cliqueId}`],
      `Tela do clique #${erro.printOrigem.cliqueId} · ${erro.printOrigem.rota}. Os círculos vermelhos assinalam os cliques.`);
  } else if (erro.print === "incluído" && !erro.printMarcado && erro.clique && erro.clique.rota !== erro.rota) {
    item.append(elemento("small", "O clique foi noutra tela. A imagem dessa tela ficou indisponível."));
  }
  anexarPrint(item, prints?.[erro.id], erro.printMarcado
    ? "Tela após o erro. Os círculos vermelhos assinalam os cliques."
    : "Tela após o erro.");
  return item;
}

function avisosDaCaptura(captura) {
  return [captura.avisoCliques, captura.avisoContextos, captura.avisoDominios, captura.avisoArmazenamento].filter(Boolean);
}

function listaDeOcorrencias(erros, prints) {
  const fragmento = document.createDocumentFragment();
  for (const erro of erros) fragmento.append(montarOcorrencia(erro, prints));
  return fragmento;
}

function montarRelatorioHtml(relatorio) {
  const conteudo = document.createElement("main");
  conteudo.append(elemento("h1", "Relatório do Analisador de Logs"));
  if (relatorio.titulo) conteudo.append(elemento("p", relatorio.titulo));
  if (relatorio.rotaInicial) conteudo.append(elemento("p", `Tela inicial: ${relatorio.rotaInicial}`));
  if (relatorio.inicio) conteudo.append(elemento("p", `Início: ${new Date(relatorio.inicio).toLocaleString("pt-PT")}`));
  if (relatorio.falha) conteudo.append(elemento("p", relatorio.falha));
  for (const aviso of avisosDaCaptura(relatorio)) conteudo.append(elemento("p", aviso));

  conteudo.append(elemento("h2", "Ocorrências"));
  if (relatorio.erros.length) {
    const ocorrencias = document.createElement("ol");
    ocorrencias.append(listaDeOcorrencias(relatorio.erros, relatorio.prints));
    conteudo.append(ocorrencias);
  } else {
    conteudo.append(elemento("p", "Nenhuma ocorrência registada."));
  }
  if (relatorio.omitidos) conteudo.append(elemento("p", `Ocorrências adicionais omitidas: ${relatorio.omitidos}.`));

  const cliques = relatorio.cliques ?? [];
  conteudo.append(elemento("h2", "Histórico de cliques na tela principal"));
  if (cliques.length) {
    const historico = document.createElement("ul");
    historico.append(...cliques.map(clique =>
      elemento("li", `${descreverClique(clique)}${clique.titulo ? " · " + clique.titulo : ""}`)));
    conteudo.append(historico);
    if (relatorio.totalCliques > cliques.length) {
      conteudo.append(elemento("p", `Exibidos os últimos ${cliques.length} de ${relatorio.totalCliques} cliques.`));
    }
  } else {
    conteudo.append(elemento("p", "Nenhum clique observado."));
  }

  return `<!doctype html><html lang="pt"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Relatório do Analisador de Logs</title><style>
:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}
main{max-width:65rem;margin:2rem auto;padding:0 1rem;overflow-wrap:anywhere}
li{margin-bottom:1rem}li>span{display:block;white-space:pre-wrap}
dt{font-weight:600}dd{margin:0 0 .4rem;white-space:pre-wrap}
figure{margin:1rem 0}img{max-width:100%;height:auto}
</style></head><body>${conteudo.outerHTML}</body></html>`;
}

function baixarArquivo(conteudo, tipo, nome) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const link = document.createElement("a");
  link.href = url;
  link.download = nome;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function preparar() {
  const [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!aba?.url) {
    estado.textContent = "O navegador não disponibilizou o endereço da aba. Abra um site HTTP ou HTTPS e confira se a extensão tem acesso ao site.";
    return;
  }
  if (aba.url.startsWith("file:")) {
    estado.textContent = "Esta aba mostra um ficheiro local. Para testar, inicie o servidor e abra http://127.0.0.1:8765/.";
    return;
  }
  if (!/^https?:\/\//.test(aba.url)) {
    estado.textContent = "Abra uma página HTTP ou HTTPS para analisar.";
    return;
  }
  const dominio = new URL(aba.url).host;
  site.textContent = aba.title && aba.title !== dominio ? `${aba.title} · ${dominio}` : dominio;

  let atualizacao;
  let ultimoHar;
  async function atualizar() {
    clearTimeout(atualizacao);
    try {
      const captura = await chrome.runtime.sendMessage({ acao: "estado", tabId: aba.id });
      const ativo = captura && captura.fase !== "concluida";
      botao.disabled = rapida.disabled = Boolean(ativo);
      parar.hidden = !ativo;
      parar.disabled = captura?.fase !== "capturando" || !captura.coletando;
      exportar.hidden = captura?.fase !== "concluida";
      lista.replaceChildren(listaDeOcorrencias(captura?.erros ?? [], captura?.prints));
      if (!captura) {
        estado.textContent = "Inicie uma captura para testar a página no seu ritmo.";
      } else if (ativo) {
        if (captura.fase === "encerrando") {
          estado.textContent = "A encerrar a captura…";
        } else if (!captura.coletando) {
          estado.textContent = "A conectar à aba…";
        } else {
          estado.textContent = captura.rapida
            ? "A capturar erros de carregamento…"
            : "Captura ativa. Pode fechar o painel e usar a página.";
        }
        if (captura.totalCliques) estado.textContent += ` Cliques observados: ${captura.totalCliques}.`;
        atualizacao = setTimeout(atualizar, 400);
      } else if (captura.falha) {
        estado.textContent = captura.falha;
      } else {
        const erros = captura.erros.reduce((total, erro) => total + (erro.tipo === "Aviso HTTP" ? 0 : erro.total), 0);
        const avisos = captura.erros.reduce((total, erro) => total + (erro.tipo === "Aviso HTTP" ? erro.total : 0), 0);
        const resumo = erros ? `Erros observados: ${erros}.` : "Nenhum erro observado durante a captura.";
        estado.textContent = resumo + (avisos ? ` Avisos HTTP: ${avisos}.` : "") +
          (!captura.rapida || captura.carregou ? "" : " A aba não concluiu o carregamento no período.") +
          (captura.omitidos ? ` Ocorrências adicionais omitidas: ${captura.omitidos}.` : "");
      }
      if (captura) for (const aviso of avisosDaCaptura(captura)) estado.textContent += " " + aviso;
    } catch (erro) {
      estado.textContent = erro.message;
      botao.disabled = rapida.disabled = false;
    }
  }

  async function enviar(acao, recarregar = false) {
    clearTimeout(atualizacao);
    if (acao === "iniciar") {
      ultimoHar = null;
      baixarSomenteHar.hidden = true;
    }
    botao.disabled = rapida.disabled = parar.disabled = true;
    try {
      await chrome.runtime.sendMessage({ acao, rapida: recarregar, tabId: aba.id });
      await atualizar();
    } catch (erro) {
      estado.textContent = erro.message;
      botao.disabled = rapida.disabled = false;
    }
  }
  botao.addEventListener("click", () => void enviar("iniciar"));
  rapida.addEventListener("click", () => void enviar("iniciar", true));
  parar.addEventListener("click", () => void enviar("parar"));
  exportar.addEventListener("click", async () => {
    exportar.disabled = true;
    try {
      const relatorio = await chrome.runtime.sendMessage({ acao: "exportar", tabId: aba.id });
      if (!relatorio) throw new Error("A captura não está disponível nesta aba.");
      const nome = `relatorio-logs-${new Date().toISOString().replace(/[:.]/g, "-")}`;
      baixarArquivo(montarRelatorioHtml(relatorio), "text/html;charset=utf-8", nome + ".html");
      if (relatorio.har) {
        ultimoHar = { texto: JSON.stringify(relatorio.har, null, 2), nome: nome + ".har" };
        baixarSomenteHar.hidden = false;
        baixarArquivo(ultimoHar.texto, "application/json;charset=utf-8", ultimoHar.nome);
        const omitidas = relatorio.har.log._requisicoesOmitidas || 0;
        estado.textContent = "Se o HAR não aparecer nos downloads, clique em Baixar somente o HAR." +
          (omitidas ? ` O limite foi atingido; ${omitidas} requisições adicionais ficaram fora.` : "");
      } else {
        ultimoHar = null;
        baixarSomenteHar.hidden = true;
        estado.textContent = "Faça uma nova captura para incluir o HAR.";
      }
    } catch (erro) {
      estado.textContent = erro.message;
    } finally {
      exportar.disabled = false;
    }
  });
  baixarSomenteHar.addEventListener("click", () => {
    if (ultimoHar) baixarArquivo(ultimoHar.texto, "application/json;charset=utf-8", ultimoHar.nome);
  });
  await atualizar();
}

preparar().catch(erro => { estado.textContent = erro.message; });
