# MeshMedia Lab WebApp — PoC Bluetooth e USB/Serial `0.1.0`

Esta pasta contém a PoC browser-only do MeshMedia Lab, com seleção de
Web Bluetooth/BLE ou Web Serial/USB.

O container e o servidor local desta etapa servem somente arquivos estáticos.
O navegador continua acessando o dispositivo diretamente por Web Bluetooth ou
Web Serial/USB; Docker não acessa o dispositivo e não funciona como backend ou
proxy.

## Escopo desta PoC

- página estática;
- detecção de contexto seguro, `navigator.bluetooth` e `navigator.serial`;
- conexão Bluetooth ao firmware MeshCore Companion BLE por Web Bluetooth;
- conexão USB ao firmware MeshCore Companion USB por Web Serial;
- leitura dos canais disponíveis;
- envio e recepção de mensagens de texto comuns;
- upload, preview, parametrização e estimativa de imagens MM1;
- envio de fragmentos MM1 por dados binários de canal;
- recepção, reassemblagem e decodificação de imagens MM1;
- protótipo AVIF opcional com encode/decode nativos do navegador;
- campo local de nome do usuário no topo, com suporte a Unicode e emoticons;
- diagnóstico somente em memória no navegador.

O codec e o protocolo Python existentes são executados no navegador por
Pyodide. Grayscale e RGB332 seguem esse caminho. O protótipo AVIF tenta
`canvas.toBlob()`/`OffscreenCanvas.convertToBlob()` com `image/avif` e usa o
encoder WASM pinado `@jsquash/avif@2.1.1` quando o Canvas devolve outro formato.
`createImageBitmap()` decodifica o resultado; o Pyodide recebe somente os bytes
AVIF e faz a fragmentação/reassemblagem MM1. O encoder WASM é carregado sob
demanda pela CDN estática e não envia a imagem para um servidor. FEC e
retransmissão seletiva continuam fora desta etapa; a progressão tiled funciona
localmente.

O AVIF browser-only exige que o navegador ou o encoder WASM produza um contêiner
AVIF real (`ftyp` com marca `avif`/`avis`). Se ambos falharem, o protótipo
rejeita a operação e não envia bytes. O WASM do encoder é uma dependência
experimental externa, carregada somente quando necessária; sua compatibilidade,
tempo de codificação e tamanho devem continuar sendo medidos.

O nome do usuário não é persistido pelo navegador nem incluído nas mensagens.
Depois de conectar o Companion, clique em `OK` para enviá-lo pelo comando
`SET_ADVERT_NAME` e gravá-lo no firmware. O firmware aceita até 31 bytes UTF-8;
emoticons ocupam mais de um byte e caracteres proibidos são rejeitados antes
do envio. O nome atualmente gravado é lido por `SELF_INFO` após a conexão e
aparece no título destacado da página.

## Fluxo de imagem

1. Escolha uma imagem local; a página gera preview sem enviá-la à hospedagem.
2. A interface inicia com codec `RGB332`, resolução `64x64`, payload
   `143 bytes (compatível BLE)` e modo `Tiled RLE`. Esses valores podem ser
   alterados
   para testes.
3. Selecione `grayscale`, `rgb332` ou `AVIF experimental`, dimensão, níveis,
   qualidade AVIF, payload e modo `legacy`, `descriptor` ou `tiled`
   (`Tiled RLE`). AVIF usa somente `legacy`.
4. No modo tiled, cada tile é comprimido independentemente e vários registros
   TL podem compartilhar o mesmo payload MM1.
5. Clique em **Preparar e estimar**. O Pyodide carrega o codec/protocolo Python
   existente, produz os bytes codificados e calcula os pacotes MM1 reais.
6. Selecione um canal e clique em **Enviar imagem**. O índice é lido do
   seletor no momento do clique; preparar a imagem antes de escolher o canal
   não fixa nem troca o destino.
7. A estação receptora lê `channelData`, valida CRC, reassembla os fragmentos e
   mostra a imagem reconstruída. O painel de recepção conserva os metadados do
   primeiro pacote válido (identificador, codec, resolução, versão, tipo de
   mídia, flags, payload e total de fragmentos), além das datas/horas do
   primeiro pacote, do fragmento zero e do último pacote observado.
   Ao lado da imagem recebida, **Melhorar** aplica suavização local para ampliar
   os pixels e **Salvar** baixa o canvas exibido como PNG. Essas ações não
   alteram os bytes MM1 nem o resultado do reassembly.

Os nomes dos parâmetros de envio e dos campos de recepção possuem tooltips
nativos do navegador: passe o mouse sobre o termo para consultar o significado
de codec, dimensões, níveis, payload MM1, modos de transmissão e metadados
recebidos.

O payload binário não aparece no painel de “Última mensagem recebida”, pois não
é uma mensagem de texto. A recepção ocorre automaticamente após
`MsgWaiting`; o botão **Verificar mensagens e bytes** também força a leitura da
fila do Companion. A WebApp também drena essa fila uma vez ao conectar, para
não perder datagramas que chegaram antes do handshake. A atividade registra o
índice do canal e o tamanho de cada datagrama recebido, sempre com data e hora
locais. Cada fragmento é validado e deduplicado antes de ser acumulado. No modo
legado, a reassemblagem só ocorre quando todos os fragmentos estão disponíveis.
No modo tiled, tiles completos são decodificados e exibidos progressivamente,
enquanto tiles incompletos permanecem como lacunas. Se não houver novos
fragmentos por 15 segundos, a tela
informa a recepção incompleta e lista os fragmentos faltantes. Isso é
diagnóstico local, não retransmissão. Quando existem fragmentos suficientes
para inferir as posições dos dados, a tela também mostra uma prévia parcial:
os fragmentos ausentes são preenchidos com preto e a mensagem informa que a
imagem não está completa. Essa prévia do caminho legado não é exportada como
imagem válida nem representa transmissão progressiva tiled.

O payload MM1 usa `143` bytes por padrão. O pacote MM1 resultante tem `164`
bytes e cabe na notificação BLE do Companion com MTU 176, depois dos 9 bytes do
frame `CHANNEL_DATA_RECV`. O limite geral de `144` bytes continua disponível
para USB/radio, mas pode ser truncado ao chegar a um receptor BLE. O transporte
usa `data_type=0xFFFF`. A primeira preparação pode demorar mais porque baixa e
inicializa o Pyodide; a execução posterior usa o runtime em cache do navegador.
O envio aguarda 2 segundos entre pacotes e mostra quantos fragmentos foram
aceitos pelo Companion. O intervalo é mantido como baseline experimental e
ocorre fora da operação serial de cada comando, permitindo drenar mensagens
recebidas entre fragmentos. O botão **Cancelar envio** interrompe os próximos
fragmentos. A aceitação pelo Companion não substitui retransmissão nem
confirma entrega pelo rádio; ao final, a interface informa explicitamente que a
entrega não foi confirmada.

Se um comando serial exceder o timeout, a conexão daquela geração é
invalidada, as operações pendentes são rejeitadas e uma reconexão aguarda o
encerramento da conexão anterior. Isso evita sobrepor comandos enquanto uma
promise antiga do Companion ainda pode estar pendente. A mesma regra vale para
envio de texto, leitura de canais, alteração do nome e leitura de
`SELF_INFO`; a aceitação local nunca é convertida em confirmação de entrega
fim a fim.
FEC e retransmissão seletiva ainda não estão habilitados. A transmissão
progressiva tiled funciona no caminho local serializado, mas não foi validada
em hardware MeshCore.

## Requisitos

- Chrome Android com suporte a Web Bluetooth para o firmware Companion BLE;
- Chrome ou Edge desktop com suporte a Web Serial para o firmware Companion USB;
- contexto seguro: `http://localhost` ou HTTPS;
- placa executando o firmware correspondente ao transporte escolhido;
- cabo USB de dados somente para o caminho USB.

Firefox e Safari não são alvos suportados nesta PoC.

## Dependência avaliada

A integração usa um import ESM versionado da biblioteca
[`@liamcottle/meshcore.js`](https://github.com/meshcore-dev/meshcore.js), versão
`1.15.1`, sob licença MIT. A versão está fixada na URL do
`src/meshcore-adapter.js`; nenhum segredo, mensagem ou dado de mídia é enviado
para o CDN. A biblioteca fornece `WebSerialConnection` e
`WebBleConnection`.

A biblioteca foi escolhida porque expõe `WebSerialConnection`, `getSelfInfo()`,
`setAdvertName()`, `getChannels()`, `sendChannelTextMessage()` e
`getWaitingMessages()`. A conexão é aberta a `115200` baud pelo protocolo
serial do Companion. O envio binário `sendChannelData()` é usado para os
fragmentos MM1, com o índice numérico do canal selecionado e `path_len=0xFF`
para flood.

O adaptador serializa as operações de canais, envio e leitura de mensagens na
mesma conexão. Isso evita que a notificação de mensagem pendente concorra com
um comando que ainda aguarda resposta do Companion. A fila é descartada ao
desconectar para permitir uma nova conexão limpa.

O uso via ESM remoto e Pyodide evita introduzir um bundler ou dependências de
build nesta etapa. As escritas BLE e o MTU efetivo para comandos binários ainda
precisam ser validados no Chrome Android com hardware real.

Os módulos Python são servidos em `/src/meshmedia_lab`. Por isso, o servidor
Python deve ser iniciado na raiz do repositório, e não com `--directory web`.

## Execução pelo terminal

Na raiz do repositório, execute:

```bash
python3 -m http.server 8000 --directory .
```

Abra <http://localhost:8000/web/> no Chrome ou Edge. Para encerrar, pressione
`Ctrl+C`.

O usuário final não precisa instalar Python quando a aplicação estiver publicada
no GitHub Pages. O servidor acima é apenas uma forma local de desenvolvimento
e ensaio.

```bash
cd web
npm test
```

Para Bluetooth, o dispositivo precisa executar firmware **MeshCore Companion
BLE** e anunciar o serviço GATT do Companion. Para USB, precisa executar
firmware **MeshCore Companion USB** e estar conectado por cabo de dados. Os
caminhos upstream correspondentes são `companion_radio_ble` e
`companion_radio_usb`.

## Execução com Docker Compose

Com Docker e Docker Compose instalados, na raiz do repositório:

```bash
docker compose -f web/docker-compose.yml up --build
```

Abra <http://localhost:8000/> no navegador. Para usar outra porta HTTP:

```bash
WEB_PORT=8080 docker compose -f web/docker-compose.yml up --build
```

Nesse caso, abra <http://localhost:8080/>. Para parar e remover o container:

```bash
docker compose -f web/docker-compose.yml down
```

O acesso Web Serial ou Web Bluetooth continua sendo concedido pelo navegador à
origem `localhost`. O container também entrega os módulos Python do
codec/protocolo para o Pyodide, mas não acessa dispositivos nem funciona como
backend.

## Publicação

O workflow `deploy-webapp.yml` publica o conteúdo desta pasta no GitHub Pages
quando a branch `master` recebe a alteração. O repositório precisa estar
configurado para usar **GitHub Actions** como fonte do Pages.

## Ensaio manual com hardware

Registrar pelo menos:

- modelo da placa e versão/build do firmware Companion USB;
- sistema operacional e versão do Chrome/Edge;
- versão `@liamcottle/meshcore.js`;
- identificação USB da porta, quando exibida pelo navegador;
- índices/nomes dos canais usados, sem registrar segredos;
- estação transmissora e receptora;
- texto enviado, horário e resultado observado;
- desconexões ou erros.

O aceite da PoC exige duas estações MeshCore reais. Testes com mock não
comprovam conexão Web Serial/Web Bluetooth nem entrega pelo rádio.

## Compatibilidade AVIF do navegador

A página não declara suporte AVIF por user-agent. A capacidade é verificada
experimentalmente no navegador: uma imagem mínima é codificada, os bytes são
validados e depois decodificados. O diagnóstico registra a estratégia nativa
ou WASM, o tamanho produzido e as dimensões reconstruídas.

O resultado é local ao navegador e não envia a imagem para endpoint remoto,
Pyodide, ESP32 ou firmware MeshCore. A CDN entrega somente o módulo WASM
pinado quando necessário. A integração definitiva depende de repetir o
protótipo nos navegadores alvo, medir bundle/desempenho e comparar os resultados
da Issue #76.
