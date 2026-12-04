# MeshMedia Lab WebApp — PoC USB/Serial `0.1.0`

Esta pasta contém a primeira PoC browser-only do MeshMedia Lab.

O container e o servidor local desta etapa servem somente arquivos estáticos.
O navegador continua acessando o dispositivo diretamente por Web Serial/USB;
Docker não acessa a porta serial e não funciona como backend ou proxy.

## Escopo desta PoC

- página estática;
- detecção de contexto seguro e `navigator.serial`;
- conexão USB ao firmware MeshCore Companion por Web Serial;
- leitura dos canais disponíveis;
- envio e recepção de mensagens de texto comuns;
- campo local de nome do usuário no topo, com suporte a Unicode e emoticons;
- diagnóstico somente em memória no navegador.

Esta entrega **não** implementa codec, Pyodide, MM1, FEC, reassemblagem ou
transporte binário. A mensagem de texto é somente um teste funcional do
Companion e não deve carregar bytes MM1.

O nome do usuário não é persistido pelo navegador nem incluído nas mensagens.
Depois de conectar o Companion, clique em `OK` para enviá-lo pelo comando
`SET_ADVERT_NAME` e gravá-lo no firmware. O firmware aceita até 31 bytes UTF-8;
emoticons ocupam mais de um byte e caracteres proibidos são rejeitados antes
do envio. O nome atualmente gravado é lido por `SELF_INFO` após a conexão e
aparece no título destacado da página.

## Requisitos

- Chrome ou Edge desktop com suporte a Web Serial;
- contexto seguro: `http://localhost` ou HTTPS;
- placa executando firmware **MeshCore Companion USB**;
- cabo USB de dados.

Firefox e Safari não são alvos suportados nesta PoC.

## Dependência avaliada

A integração usa, por enquanto, um import ESM versionado da biblioteca
[`@liamcottle/meshcore.js`](https://github.com/meshcore-dev/meshcore.js), versão
`1.15.1`, sob licença MIT. A versão está fixada na URL do
`src/meshcore-adapter.js`; nenhum segredo, mensagem ou dado de mídia é enviado
para o CDN.

A biblioteca foi escolhida porque expõe `WebSerialConnection`, `getSelfInfo()`,
`setAdvertName()`, `getChannels()`, `sendChannelTextMessage()` e
`getWaitingMessages()`. A conexão é aberta a `115200` baud pelo protocolo
serial do Companion. O envio binário `sendChannelData()` não é usado nesta
PoC.

O adaptador serializa as operações de canais, envio e leitura de mensagens na
mesma conexão. Isso evita que a notificação de mensagem pendente concorra com
um comando que ainda aguarda resposta do Companion. A fila é descartada ao
desconectar para permitir uma nova conexão limpa.

O uso via ESM remoto evita introduzir um bundler ou dependências de build antes
de comprovar o fluxo USB/serial. Antes da integração MM1, a dependência deverá ser
reavaliada quanto a bundle browser, política de carregamento, versão fixada e
limites reais do Companion.

## Execução pelo terminal

Na raiz do repositório, execute:

```bash
python3 -m http.server 8000 --directory web
```

Abra <http://localhost:8000/> no Chrome ou Edge. Para encerrar, pressione
`Ctrl+C`.

O usuário final não precisa instalar Python quando a aplicação estiver publicada
no GitHub Pages. O servidor acima é apenas uma forma local de desenvolvimento
e ensaio.

```bash
cd web
npm test
```

O dispositivo precisa estar executando o firmware MeshCore Companion compatível
com USB/serial e estar conectado por USB. O caminho upstream correspondente é
documentado como `companion_radio_usb`.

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

O acesso Web Serial continua sendo concedido pelo navegador à origem
`localhost`; o container apenas entrega `index.html`, CSS e JavaScript.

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
comprovam conexão Web Serial nem entrega pelo rádio.
