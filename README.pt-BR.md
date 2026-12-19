# Analisador de Logs

[![Testes](https://github.com/GFaria0101/Analisador-de-logs/actions/workflows/testes.yml/badge.svg)](https://github.com/GFaria0101/Analisador-de-logs/actions/workflows/testes.yml)

[English](README.md) · **Português (Brasil)**

Importa logs de aplicação para SQLite e gera um resumo por nível. Requer Python 3.10 ou superior e usa a biblioteca padrão.

Use `python analisador.py --version` para identificar sua cópia sem abrir o banco. A partir da release `v1.4.1`, esse número coincide com a versão da extensão e com a [release no GitHub](https://github.com/GFaria0101/Analisador-de-logs/releases) (sem o prefixo `v`).

A partir da pasta do projeto, rode:

```bash
python analisador.py importar exemplos/aplicacao.log
python analisador.py resumo --nivel ERROR
```

Por padrão, o programa usa o arquivo `logs.sqlite3` da pasta atual. Use `--banco caminho.sqlite3` antes do subcomando para escolher outro arquivo. Só `importar` cria um banco. `pesquisar` e `resumo` abrem o banco existente em modo de somente leitura e retornam erro se ele não existir.

## Formato inicial

Use um arquivo UTF-8 com um evento por linha. Cada evento tem data, nível e mensagem, com colchetes opcionais em torno do nível.

```text
2026-11-23T09:02:00Z [ERROR] Tempo limite ao consultar o catálogo
```

Horários aceitam até nove dígitos na fração de segundo. O banco e os filtros de período usam precisão de microssegundos: os dígitos depois do sexto são descartados. Datas sem fuso são tratadas como UTC. O programa normaliza `WARN` para `WARNING`, ignora linhas vazias e guarda linhas de formato desconhecido para pesquisa.

A importação é feita por caminho e conteúdo do arquivo. Repetir a importação do mesmo arquivo intacto mantém os totais. Um arquivo alterado é importado como uma nova versão completa, então use arquivos de log fechados para evitar contar novamente eventos de arquivos que ainda recebem linhas.

Arquivos grandes são processados em partes, sem carregar o log inteiro na memória. Para manter a verificação de duplicatas, o programa pode usar espaço na pasta temporária do sistema equivalente ao tamanho do log.

Importe logs rotacionados em gzip diretamente, por exemplo: `python analisador.py importar portal.log.1.gz --site Portal`. O conteúdo deve ser UTF-8. A origem exibida é o arquivo compactado, e a verificação de duplicatas usa os bytes desse arquivo.

Para importar vários arquivos de uma vez, informe todos no mesmo comando ou use um padrão entre aspas, que funciona também no PowerShell e no Prompt de Comando:

```bash
python analisador.py importar portal.log portal.log.1 portal.log.2.gz --site Portal
python analisador.py importar "logs/portal.log*" --site Portal
```

Cada arquivo é importado separadamente, com as mesmas regras de duplicatas. Um arquivo repetido no comando é importado uma vez. Se um arquivo falhar, os outros continuam sendo importados; no fim, o programa informa quantos falharam e retorna erro. Um padrão sem nenhum arquivo correspondente interrompe o comando antes de importar.

## Pesquisa por site

Exporte ou copie um arquivo de log fechado do servidor ou da plataforma de hospedagem. Depois, importe-o com o nome do site:

```bash
python analisador.py importar "/caminho/site.log" --site "Portal"
python analisador.py resumo --site "Portal" --nivel ERROR
python analisador.py pesquisar --site "Portal"
python analisador.py pesquisar --site "Portal" --nivel WARNING --texto "pagamento"
```

Para ver contagens e eventos recentes de um único site, use `resumo --site`. Sem indicar um site, o resumo considera todas as importações.

A pesquisa prioriza eventos críticos e erros, seguidos de possíveis erros encontrados por palavras-chave. Use `--nivel` para buscar um nível específico ou `--todos` para incluir todos os níveis; as duas opções não podem ser combinadas. A pesquisa mostra a origem e o número da linha de cada resultado. Sem `--site`, pesquisa todas as importações. Use `--limite` para mudar o máximo de 30 resultados.

Além do formato inicial, o programa lê logs de acesso no formato comum de Nginx/Apache (HTTP 5xx como erro e 4xx como aviso) e JSON com um objeto por linha e campos reconhecidos de nível ou status. Cada linha de texto UTF-8 de um formato desconhecido fica pesquisável com `--todos`. Palavras como “erro” e “exception” nessas linhas geram uma classificação de possível erro. Linhas sem data reconhecida aparecem como “sem data”.

A coleta é por arquivo exportado. Os logs internos de um site dependem do acesso à hospedagem ou ao servidor, e os erros do navegador precisam de uma exportação ou da instrumentação do site. Em bancos antigos, linhas descartadas pela primeira versão só podem ser recuperadas importando os arquivos originais em um banco novo.

Para usar os resultados em scripts, rode `python analisador.py pesquisar --site "Portal" --formato jsonl`. A saída tem um objeto JSON por linha, com `data_utc`, `nivel`, `origem`, `linha` e `mensagem`. Sem data reconhecida, `data_utc` é `null`; sem resultados, a saída fica vazia. Os filtros, a ordem e o limite não mudam. O formato padrão continua sendo texto. Revise as mensagens e os caminhos locais antes de compartilhar a saída.

A saída é sempre gravada em UTF-8. Assim, redirecionar os resultados para um arquivo (por exemplo, `> resultados.txt`) preserva caracteres que a página de código do Windows não representa.

## Pesquisar por período

Use o horário de início e fim de um incidente para restringir os resultados. Os dois limites são opcionais e podem ser combinados com os filtros de site, texto e nível:

```bash
python analisador.py pesquisar --site "Portal" --desde 2026-12-05T14:00:00Z --ate 2026-12-05T14:30:00Z
```

`--desde` inclui o início e `--ate` exclui o fim. Use datas ou horários ISO 8601. Uma data sem horário começa à meia-noite, e horários sem fuso usam UTC. Eventos sem data reconhecida ficam fora da busca quando há um filtro de período. Sem esse filtro, continuam pesquisáveis.

## Erros ao abrir uma página no Chrome ou Edge

1. Abra `chrome://extensions` no Chrome ou `edge://extensions` no Edge (versão 125 ou superior).
2. Ative o modo de desenvolvedor e escolha **Carregar sem compactação**. Selecione a pasta `extensao` do projeto.
3. Abra o site que quer testar. Clique no ícone **Analisador de Logs** na barra de extensões. O painel mostra o título e o domínio da aba ativa.
4. Clique em **Recarregar e analisar**. O navegador exibe um aviso de depuração enquanto a extensão observa os primeiros 10 segundos da abertura.

A lista agrupa ocorrências repetidas e mostra exceções JavaScript, chamadas de erro do console, erros do navegador, falhas de rede e códigos HTTP. Respostas 4xx aparecem como avisos. Se as ferramentas de desenvolvimento estiverem usando a depuração da aba, feche-as e tente novamente.

Os resultados concluídos ficam disponíveis ao reabrir o painel na mesma aba durante a sessão do navegador. O modo manual acompanha os eventos que o navegador disponibiliza por depuração. Para consultar logs internos do servidor, use a importação de arquivos.

### Capturar erros durante o uso da página

No painel da extensão, clique em **Iniciar captura**. Feche o painel e reproduza o problema na mesma aba. Se o erro acontece ao abrir o site, recarregue a aba após iniciar a captura e prossiga com o teste. Quando terminar, abra o painel na mesma aba e clique em **Parar captura**.

A captura manual continua até você parar, fechar a aba ou o navegador encerrar a depuração. O painel agrupa repetições e preserva as ocorrências distintas ao longo da captura. A opção **Recarregar e analisar** continua disponível para uma verificação rápida de 10 segundos.

### Página local para testar a extensão

No Windows, extraia o ZIP e execute `Iniciar-teste-Windows.cmd` para iniciar o servidor e abrir o navegador padrão. É preciso ter Python 3 instalado. Se o navegador padrão for diferente do que tem a extensão, copie o endereço mostrado no terminal para o Chrome ou Edge correto. Em outros sistemas, na pasta do projeto, rode `python exemplos/testar_extensao.py` e abra <http://127.0.0.1:8765/> no navegador em que a extensão está instalada. Se estiver testando no seu computador, execute o comando nesse computador.

Use **Recarregar e analisar** para capturar os erros da abertura ou **Iniciar captura** para testar os botões. O painel deve mostrar **Console**, **Exceção JavaScript**, **Erro HTTP** (500) e **Aviso HTTP** (404). Encerre o servidor com Ctrl+C no terminal.

### Como interpretar o diagnóstico

Cada ocorrência mostra o horário, a rota ativa e, quando disponível, a função e o arquivo com linha e coluna. Para erros HTTP e de rede, o painel mostra a requisição, incluindo método, endereço e tipo de recurso quando o navegador os fornece. Se a requisição começou em outra tela, a rota inicial também aparece.

Quando a ocorrência é registrada até cinco segundos após uma navegação observada, o painel mostra o percurso e o tempo decorrido. Essa proximidade ajuda a reproduzir o incidente. Mudanças visuais sem alteração de rota podem passar despercebidas. Uma resposta 5xx indica o tipo de falha relatada pelo serviço, gateway ou intermediário. Para descobrir a causa interna, use o horário e o endpoint para procurar o evento correspondente nos logs do serviço.

Para testar essa informação, inicie a captura manual na página local e clique em **Mudar de rota e gerar HTTP 500**. O painel deve mostrar a nova rota, a navegação recente e a requisição `GET /teste/http-500`.

### Exportar relatório com cliques e imagens

1. Inicie a captura manual e reproduza a falha na mesma aba.
2. Ao registar uma ocorrência de erro ou aviso HTTP, o analisador pede automaticamente uma imagem da área visível. Ocorrências idênticas agrupadas compartilham a imagem da primeira ocorrência.
3. Pare a captura para ver as imagens no painel. Clique em **Exportar relatório (HTML + HAR)** para baixar dois arquivos com o mesmo nome-base: o HTML com o diagnóstico e as imagens, e o HAR com as requisições HTTP/HTTPS observadas durante a captura. Se o navegador bloquear o segundo download, clique em **Baixar somente o HAR**.

O relatório inclui os últimos 80 cliques na tela principal, com horário, elemento e rótulo quando disponível. Um erro pode mostrar o último clique observado até 15 segundos antes. Esse clique serve de pista para reprodução. Cliques dentro de iframes podem não aparecer e a extensão não registra o texto digitado nos campos.

Os círculos vermelhos no print marcam até seis cliques recentes, numerados conforme o histórico. Se a rota ou a área visível mudar, o relatório pode mostrar duas imagens: a tela do clique com a marcação e a tela após o erro. Durante a captura, a extensão guarda temporariamente a última imagem da aba e a imagem do último clique para associá-las a um erro. Só as imagens associadas aparecem no relatório. Para testar uma mudança de página completa, clique em **Abrir outra página e gerar erros** na página local com a captura ativa. As imagens são reduzidas quando necessário para caber no relatório e ficam limitadas pelo espaço disponível por captura. Se o navegador recusar a imagem ou atingir o limite, o motivo aparece junto à ocorrência. A imagem inclui o conteúdo visível na aba, incluindo possíveis dados do trabalho. Revise o arquivo antes de compartilhá-lo. O relatório é criado localmente pelo navegador.

O HAR inclui as primeiras 500 requisições HTTP/HTTPS observadas na aba e nos contextos já acompanhados, com método, endereço sem parâmetros, status quando disponível e tempos aproximados. Não inclui cabeçalhos, cookies, credenciais na URL nem corpos de requisição ou resposta. O domínio e o caminho ainda podem conter dados sensíveis: revise o HAR antes de compartilhar. Capture novamente para incluir o HAR em um relatório de uma versão anterior.

### Cobertura do Console e da rede

A extensão acompanha os erros que o Chrome ou Edge disponibiliza à aba analisada. Além dos erros da página principal, inclui iframes e workers associados pelo navegador. O relatório mostra o contexto, a origem e os primeiros quadros da pilha, quando o navegador os fornece. Uma mesma falha pode aparecer como mensagem do Console e como ocorrência de rede.

Erros anteriores só aparecem quando o navegador ainda os tem em memória. Eles recebem a indicação de registro anterior à captura. Os arquivos internos do servidor e os contextos que o navegador não disponibiliza à extensão continuam a exigir outras fontes. A página de teste inclui o botão **Gerar erros no iframe e no worker**.
