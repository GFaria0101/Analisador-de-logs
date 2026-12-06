const site = document.querySelector("#site");
const botao = document.querySelector("#iniciar");
const rapida = document.querySelector("#rapida");
const parar = document.querySelector("#parar");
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

function preencher(erros) {
  lista.replaceChildren(...erros.map(erro => {
    const item = document.createElement("li");
    const titulo = document.createElement("strong");
    titulo.textContent = erro.total > 1 ? `${erro.tipo} (${erro.total}×)` : erro.tipo;
    const detalhe = document.createElement("span");
    detalhe.textContent = erro.texto;
    item.append(titulo, detalhe);
    const campos = [
      ["Diagnóstico", erro.diagnostico],
      ["Tela no momento do erro", erro.rota],
      ["Navegação recente", descreverNavegacao(erro.navegacao)],
      ["Local", erro.origem],
      ["Função", erro.funcao],
      ["Recurso solicitado", erro.recurso],
      ["Tela que iniciou a requisição", erro.telaDaRequisicao !== erro.rota ? erro.telaDaRequisicao : ""],
      ["Horário", erro.primeiro && (erro.total > 1
        ? `${hora.format(erro.primeiro)}–${hora.format(erro.ultimo)}` : hora.format(erro.primeiro))],
    ];
    const contexto = document.createElement("dl");
    for (const [rotulo, valor] of campos) {
      if (!valor) continue;
      const nome = document.createElement("dt");
      const descricao = document.createElement("dd");
      nome.textContent = rotulo;
      descricao.textContent = valor;
      contexto.append(nome, descricao);
    }
    item.append(contexto);
    return item;
  }));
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
  async function atualizar() {
    clearTimeout(atualizacao);
    try {
      const captura = await chrome.runtime.sendMessage({ acao: "estado", tabId: aba.id });
      const ativo = captura && captura.fase !== "concluida";
      botao.disabled = rapida.disabled = Boolean(ativo);
      parar.hidden = !ativo;
      parar.disabled = captura?.fase !== "capturando" || !captura.coletando;
      preencher(captura?.erros ?? []);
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
    } catch (erro) {
      estado.textContent = erro.message;
      botao.disabled = rapida.disabled = false;
    }
  }

  async function enviar(acao, recarregar = false) {
    clearTimeout(atualizacao);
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
  await atualizar();
}

preparar().catch(erro => { estado.textContent = erro.message; });
