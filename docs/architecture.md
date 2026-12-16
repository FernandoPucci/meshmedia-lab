# Arquitetura do laboratorio

O laboratorio usa o layout `src/` para separar o pacote Python do codigo de
teste e dos artefatos experimentais. As fases do SDD descrevem a ordem de
evolucao; elas nao criam acoplamento entre as pastas.

As aplicacoes de teste local ficam fora do pacote principal. Elas simulam o
ambiente de uso sem transformar Pillow ou UDP em dependencias obrigatorias do
codec.

## Mapeamento do SDD

| Componente do SDD | Localizacao |
|---|---|
| Image Source | `src/meshmedia_lab/application/source.py` |
| Encoder | `src/meshmedia_lab/codec/encoder.py` |
| Decoder | `src/meshmedia_lab/codec/decoder.py` |
| Codec RGB332 | `src/meshmedia_lab/codec/rgb332.py` |
| Fragmenter | `src/meshmedia_lab/protocol/fragmenter.py` |
| Reassembler | `src/meshmedia_lab/protocol/reassembler.py` |
| CRC | `src/meshmedia_lab/protocol/crc.py` |
| Contrato FEC abstrato | `src/meshmedia_lab/fec/contract.py` |
| Preparacao FEC | `src/meshmedia_lab/fec/transmission.py` |
| Packet/Header | `src/meshmedia_lab/protocol/packet.py` |
| Frames e reassemblagem FEC | `src/meshmedia_lab/protocol/fec.py` |
| Transmitter | `src/meshmedia_lab/transport/transmitter.py` |
| Receiver | `src/meshmedia_lab/transport/receiver.py` |
| Transport Adapter | `src/meshmedia_lab/transport/adapter.py` |
| Channel Simulator | `src/meshmedia_lab/simulation/channel.py` |
| Pipeline da aplicacao | `src/meshmedia_lab/application/pipeline.py` |
| UDP local | `src/meshmedia_lab/transport/udp.py` |
| Reed-Solomon standalone | `src/meshmedia_lab/fec/reed_solomon.py` |
| Aplicacao TX | `apps/local/tx.py` |
| Aplicacao RX | `apps/local/rx.py` |
| Integracao Pillow | `apps/local/image_io.py` |
| Perfil de transmissao | `docs/transmission-profile.md` |
| Transmission Descriptor | `docs/transmission-descriptor.md` |
| Modelo/parser do descritor | `src/meshmedia_lab/protocol/descriptor.py` |
| Framing tiled e reassembly progressiva | `src/meshmedia_lab/protocol/tiled.py` |
| Packetização/reassembly AVIF Tiled v3 | `src/meshmedia_lab/protocol/avif_tiled.py` |
| Tiler e pipeline AVIF Tiled v3 | `src/meshmedia_lab/application/avif_tiled.py` |
| Especificação AVIF Tiled v3 | `docs/avif-tiled-v3.md` |
| Renderer progressivo | `src/meshmedia_lab/application/render.py` |
| Matriz de experimentos | `docs/experiment-matrix.md` |
| Experimento RGB332 | `benchmarks/rgb332_experiment.py` |
| Benchmark AVIF/RGB332/Grayscale16 | `benchmarks/avif_comparison.py` |
| Executor Issue #24 | `benchmarks/issue24/` e `benchmarks/issue24_experiment.py` |
| Artefatos Issue #24 | `experiments/issue-24/` |
| WebApp PoC transportes/texto | `web/` |
| Fila de operações do Companion | `web/src/serial-operation-queue.js` |
| Transmission Pacer | `web/src/transmission-pacer.js` |
| Estado de entrega e caminho recebido | `web/src/meshcore-delivery.js` |
| Referência numérica de canal WebApp | `web/src/channel-reference.js` |
| Sessão de recepção de imagem WebApp | `web/src/incoming-image-session.js` |
| Runtime browser do codec/MM1 | `web/src/pyodide-codec.js` |
| Protótipo AVIF browser-only | `web/src/avif-browser.js` e encoder WASM AVIF sob demanda |

## Limites

- `codec` transforma imagens em uma representacao binaria e a reconstrui.
- `protocol` conhece a organizacao dos pacotes, mas nao conhece radio.
- `transport` envia e recebe bytes por uma interface substituivel.
- `simulation` injeta as condicoes de um canal sem alterar o protocolo.
- `application` coordena os componentes, sem implementar seus detalhes.
- `Transmission Pacer` calcula o intervalo entre operações seriais, aplica
  jitter e adapta gradualmente o intervalo a sinais locais observáveis
  (timeout e falha contextual de drenagem). Erros Companion não classificados
  não geram backoff; `maxConsecutiveErrors` limita novas adaptações até sucesso
  ou reset. Ele não conhece DOM, MeshCore, MM1, CRC, codec ou o estado interno
  da fila.
- `apps/local` fornece executaveis de validacao, sem ser parte do codec.
- O codec RGB332 aprovado usa o envelope MM1 v1 existente; o harness UDP
  experimental continua disponivel apenas para validacao local separada.
- O codec e responsabilidade da aplicacao cliente. No modo legado, `protocol`
  transporta bytes opacos e valida somente o envelope, metadados de protocolo
  e CRC; ele nao interpreta pixels nem chama encoder/decoder.
- O `Transmission Descriptor` v1 e uma extensao com validacao especifica dos
  codecs atualmente registrados. A extensao tiled/RLE e codec-aware e nao deve
  ser confundida com o contrato generico do MM1 legado.

## Fluxo TX/RX local

```text
Arquivo de imagem
       |
       v
apps.local.tx -- Pillow -> matriz grayscale
       |
       v
ImageEncoder -> ImageMetadata + bytes codificados
       |
       v
Fragmenter -> Packet -> CRC -> UdpSender
       |
       | UDP localhost, um datagrama por mensagem
       v
UdpReceiver -> Packet.from_bytes -> CRC
       |
       v
Reassembler -> EncodedImage -> ImageDecoder
       |
       v
apps.local.rx -- Pillow -> arquivo e visualizacao
```

## Metadados no pacote

O RX precisa decodificar a imagem sem compartilhar configuracao com o TX.
Por isso, cada pacote transporta:

- Versao do protocolo.
- Tipo de midia.
- Identificador do codec.
- Identificador da imagem.
- Numero e total de fragmentos.
- Largura e altura.
- Quantidade de niveis de grayscale.
- Flags, payload e CRC.

O overhead atual e intencionalmente visivel nos logs. A otimizacao do
cabecalho fica para depois da medicao, conforme o SDD.

O campo `codec` identifica a representacao que a aplicacao deve interpretar:
`0x01` para grayscale packed, `0x02` para RGB332 e `0x03` para AVIF no caminho
legado. Grayscale16 usa `0x01` com `levels=16`; nao existe um ID separado.
AVIF usa `levels=0` e nao participa do descritor v1 nesta etapa. Um codec futuro
precisa de registro proprio e nao recebe um ID implicitamente.

## Modos de transmissao MM1 v1

O caminho default continua sendo o modo legado. Cada fragmento possui o
cabecalho v1 de 19 bytes, metadados de imagem, payload e CRC. O primeiro payload
comeca diretamente com dados codificados.

O modo com descritor e uma extensao opt-in implementada no protocolo v1. Ele
mantem o cabecalho, o CRC e os fragmentos posteriores, mas coloca no primeiro
payload um prefixo compacto:

```text
header v1 | marker | descriptor_length | descriptor_body | dados
```

O `Reassembler` atualizado seleciona o modo pela flag `0x04` (todos os
fragmentos), usa o parser puro centralizado e remove o prefixo antes de montar
os dados. O receptor legado nao conhece esse prefixo; portanto os
modos devem ser selecionados explicitamente e nao sao transparentemente
interoperaveis.

```mermaid
flowchart TD
    A[Configuracao explicita] --> B{Modo}
    B -->|Legado| C[Header v1 + dados no primeiro payload]
    B -->|Descritor inline| D[Header v1 + marker + length + descritor + dados]
    C --> E[CRC-16 por pacote]
    D --> E
    E --> F[Transporte substituivel]
    F --> G[Receiver valida pacote]
    G --> H{Descritor presente?}
    H -->|Nao| I[Metadados do cabecalho v1]
    H -->|Sim| J[Reassembler valida e remove prefixo do zero]
    I --> K[Reassembler]
    J --> K
    K --> L[Decoder]
```

O ADR 0004 substitui a proposta anterior de nao duplicar metadata: o corpo v1
repete midia, codec, dimensoes e levels e exige igualdade com os headers.
image_id e contadores nao sao repetidos. O corpo inclui versao e encoded_length
obrigatorio; compressao NONE, parametros extras vazios e nenhum campo FEC.
O limite de payload considera o prefixo de 19 bytes. O RX conserva dados fora de
ordem em armazenamento limitado pelo tamanho derivado de metadata validada,
nao prealoca por comprimentos arbitrarios e so decodifica apos descritor valido,
todos os fragmentos e tamanho exato. Erros estendidos sao terminais; CRC e
validado antes do parser. Legado comeca diretamente com dados, mesmo "TD".

## Interface FEC na arquitetura

FEC nao e parte do encoder de imagem nem do transporte. A camada implementada fica
entre os bytes codificados e a fragmentacao:

```mermaid
flowchart LR
    A[Image Encoder] --> B[Bytes codificados]
    B --> C[Particao em blocos]
    C --> D[FEC Encoder abstrato]
    D --> E[Simbolos de origem e reparo]
    E --> F[FecPacketizer / Fragmenter MM1 v1]
    F --> G[Packet + CRC]
    G --> H[Transport Adapter]
    H --> I[Packet + CRC validado]
    I --> J[FEC Decoder abstrato]
    J --> K[Bytes de origem]
    K --> L[Reassembler e Image Decoder]
```

O contrato abstrato de FEC esta implementado em
`src/meshmedia_lab/fec/contract.py` e documentado em
`docs/error-control.md`. A implementacao standalone de Reed-Solomon em
`src/meshmedia_lab/fec/reed_solomon.py` gera simbolos de reparo em memoria.
`src/meshmedia_lab/fec/transmission.py` prepara blocos sem conhecer o
protocolo; `src/meshmedia_lab/protocol/fec.py` identifica e transporta os
simbolos como uma extensao opt-in dentro do payload MM1 v1.

O modo FEC repete a configuracao, o bloco, o simbolo e os metadados de
comprimento em cada frame. O header MM1 de 19 bytes e o CRC permanecem
inalterados. O RX agrupa frames por transmissao e bloco, trata posicoes ausentes
como erasures e chama o `FecDecoder` antes de entregar os bytes ao decoder de
imagem.

O modo tiled é uma extensão opt-in separada do FEC. Cada pacote MM1 pode
carregar vários registros `TL` de tiles RLE; o primeiro pacote também carrega o
descritor v2. `TileReassembler` percorre todos os registros, mantém estado por
tile e entrega o tile ao renderer assim que todos os seus bytes estiverem
presentes e validados.

## Execucao

Instale o extra local:

```bash
python3 -m pip install -e '.[local]'
```

Inicie o RX em um terminal:

```bash
PYTHONPATH=src:. python3 -m apps.local.rx --port 9000 --output artifacts/received.png --display --log-level DEBUG
```

Inicie o TX em outro:

```bash
PYTHONPATH=src:. python3 -m apps.local.tx --image input.jpg --port 9000 --resolution 32x32 --levels 16 --payload 64 --log-level DEBUG
```

O teste automatizado equivalente está em
`tests/integration/test_local_apps.py` e inicia TX e RX como processos
separados.

## Fluxo do experimento RGB332

O experimento da Issue #38 pode validar o codec em memoria, pelo caminho MM1
local ou pelo harness UDP localhost. O harness continua separado do protocolo,
enquanto o caminho MM1 usa o pacote v1 sem alterar seu layout:

```text
Imagem RGB ou grayscale
    |
    v
Codec selecionado -> bytes codificados
    |                    |
    |                    +--> contagem analitica de fragmentos MM1
    v                         (payload 64, header 19, CRC 2)
Decoder selecionado -> imagem reconstruida
```

O benchmark e o harness usam Pillow somente na borda para carregar e salvar
imagens. O campo `codec` seleciona grayscale (`0x01`) ou RGB332 (`0x02`) e o
campo `levels` vale `0` somente para RGB332. O Transmission Descriptor nao e
obrigatorio. O harness UDP possui um enquadramento local separado e nao deve
ser confundido com o envelope MM1.

Qt e retransmissao permanecem componentes futuros; o FEC agora e uma extensao
experimental opt-in no pipeline local e o descritor continua opcional.
Pillow e usado pelas aplicacoes locais e pelo benchmark RGB332 somente na
borda. A integração WebApp/MeshCore Companion existe parcialmente por Web
Serial, mas a validação física, a entrega fim a fim e o transporte confiável
continuam futuros.
Os limites e formatos do transporte MeshCore usados como referencia estao em
[`meshcore-reference.md`](meshcore-reference.md).

## Harness de comparacao da Issue #24

O executor da Issue #24 permanece fora do pacote de protocolo e coordena os
componentes existentes em tres caminhos:

```text
fixture grayscale
    -> encoder
    -> CRC-only: Fragmenter -> Packet -> Reassembler
    -> CRC+RS: FecTransmission -> FecPacketizer -> FecReassembler
    -> RS-only: FecTransmission -> FecSymbolFrame experimental -> RS decoder
```

O simulador de falhas do harness fornece uma sequencia deterministica de
eventos, registra perdas/corrupcoes e aplica corrupcao no payload ou no simbolo.
Ele nao modifica o formato MM1. O RS-only nao passa pelo `Packet` e nao deve ser
interpretado como uma extensao wire do protocolo.

O executor tambem gera as imagens de referencia e resultado, resultados brutos,
resumos, graficos e um visualizador local com dois paineis de mesma escala.


## WebApp browser-only — arquitetura-alvo

A aplicação web é planejada como uma página estática hospedada em GitHub Pages
(HTTPS). O usuário abre a URL e conecta diretamente o MeshCore Companion por
Web Serial/USB ou Web Bluetooth, sem instalar software, clonar o repositório,
iniciar backend local ou executar Docker/Python na máquina.

Para desenvolvimento da PoC `0.1.0`, os assets também podem ser servidos por
`python3 -m http.server` ou pelo Nginx definido em
`web/docker-compose.yml`. Essas opções não participam do transporte: o
dispositivo continua sendo acessado diretamente pelo navegador.

A WebApp consome o codec e os módulos de protocolo Python existentes em
`src/meshmedia_lab/` **sem alterar ou reescrever suas implementações**. A PoC
executa esses módulos no navegador com Pyodide/WebAssembly; os arquivos Python
são servidos como assets estáticos no desenvolvimento, Docker e publicação.

A biblioteca meshcore.js usa `WebSerialConnection` para o firmware MeshCore
Companion compatível com USB e `WebBleConnection` para o firmware Companion BLE.
A PoC usa `sendChannelData()` com `data_type=0xFFFF` para transportar pacotes
MM1 v1. O limite geral é de 165 bytes por mensagem de dados de canal, enquanto
o caminho BLE usa no máximo 164 bytes por pacote MM1 (payload MM1 de 143 bytes)
para caber no frame `CHANNEL_DATA_RECV` e na notificação GATT. O limite foi
derivado do MTU 176 configurado pelo Companion e ainda deve ser confirmado em
hardware Android identificado.

```mermaid
flowchart LR
    subgraph TX["TX — navegador / HTTPS"]
        TUI["Web UI"] --> PYTX["Pyodide<br/>codec + MM1 existente"]
        PYTX --> SERIALTX["Adaptador Web Serial/USB ou BLE"]
    end
    SERIALTX <--> MESH["MeshCore Companion<br/>canal privado"]
    MESH <--> SERIALRX["Adaptador Web Serial/USB ou BLE"]
    subgraph RX["RX — navegador / HTTPS"]
        SERIALRX --> PYRX["Pyodide<br/>MM1 + codec existente"]
        PYRX --> RUI["Web UI<br/>imagem reconstruída"]
    end
```

GitHub Pages entrega somente os assets estáticos. Upload, preview, codificação,
fragmentação, recepção, reassemblagem e decodificação devem ocorrer no
navegador; imagens e pacotes não são enviados à hospedagem.

A primeira entrega validada em código foi a prova de texto. A etapa atual também
prepara imagens com o codec Python via Pyodide, fragmenta pelo MM1 v1, estima
mensagens, envia dados binários de canal e reassembla/decodifica no receptor.
Para AVIF, o runtime tenta o Canvas nativo e carrega sob demanda o encoder WASM
pinado `@jsquash/avif@2.1.1` quando necessário; ambos os caminhos validam o
contêiner antes de passar bytes ao MM1.
Ainda não há ensaio com duas placas físicas nem garantia de entrega sem perdas:
FEC e retransmissão continuam fora do escopo. Chrome/Edge desktop são o alvo
de Web Serial e Chrome Android é o alvo de Web Bluetooth; suporte Linux deve
ser testado cedo. A página deve detectar ausência de `navigator.serial` ou
`navigator.bluetooth` e orientar o usuário. Não declarar suporte a Firefox ou
Safari sem adaptador validado.

Os adaptadores Web Serial/USB e Web Bluetooth e as integrações de runtime serão
componentes novos, externos aos módulos de codec existentes. O protocolo MM1 v1 e seus vetores de teste
permanecem inalterados. A integração real continua sujeita a validação com duas
placas físicas e aos limites efetivos do transporte MeshCore.

Na PoC, o adaptador mantém uma fila única para `getChannels()`,
`sendChannelTextMessage()`, `sendChannelData()` e `getWaitingMessages()`. Isso
evita que notificações de mensagem ou dados pendentes concorram com comandos no
mesmo enlace do Companion. A fila não altera o wire format MM1 e é descartada
ao desconectar para permitir uma nova seleção de transporte/dispositivo.

Texto e imagem resolvem o `channelIdx` numérico do valor atual do seletor no
momento do envio. A posição visual da opção, o nome do canal e referências
cacheadas não são usados como destino; o adaptador normaliza e valida o índice
antes de chamar o Companion. Assim, os dois caminhos compartilham a mesma
referência de canal sem alterar o pacote MM1 ou o enquadramento `GRP_DATA`.

Após o handshake, a WebApp faz uma leitura inicial da fila do Companion e
continua atendendo `MsgWaiting`. Isso cobre datagramas que chegaram antes da
conexão da interface, sem transformar `GRP_DATA` em mensagem textual.

As notificações `MsgWaiting` são coalescidas durante uma drenagem: se outra
notificação chegar enquanto `getWaitingMessages()` estiver em andamento, uma
nova drenagem é executada ao final. No navegador, cada pacote MM1 é validado uma
vez e guardado por `fragment_number`; a reassemblagem e a decodificação só
ocorrem quando o total de fragmentos únicos informado no pacote estiver
presente. A interface conserva os metadados do primeiro pacote válido, mostra
o progresso e registra data/hora dos eventos. Um período de inatividade informa
os fragmentos faltantes, mas não implementa retransmissão. Quando há fragmentos
não consecutivos suficientes para inferir o tamanho do payload, o runtime Python
existente também gera uma prévia parcial com bytes ausentes preenchidos com
zero; a UI marca essa imagem como incompleta e não a trata como reconstrução
válida. Isso é diagnóstico, não transmissão progressiva.

O envio de imagens usa um intervalo operacional de 2 segundos entre pacotes
MM1 confirmados pelo Companion. O `Transmission Pacer` oferece as estratégias
`FIXED`, `JITTER` e `ADAPTIVE`, com limites e backoff configuráveis. O comando
serial termina antes do intervalo; a fila fica livre durante a espera e a
recepção continua sendo drenada entre fragmentos. A UI acompanha aceitação
local com contador e barra de progresso; esse intervalo não é codificado nos
pacotes e não representa entrega RF.

A WebApp exibe separadamente envio, aceitação local pelo Companion e entrega
não confirmada. O `SendConfirmed` da biblioteca não é usado como ACK de imagem:
ele é associado pelo Companion a mensagens diretas, enquanto os fragmentos
usam `GRP_DATA` sem identidade/timestamp de aplicação. Assim, não há estado
`ACK recebido` para imagens nem tempo até ACK calculado. A recepção exibe a
quantidade codificada de hashes de caminho somente quando consistente entre os
fragmentos; `pathLen=0xff` e valores inválidos resultam em `não informado`.

O topo da interface também exibe um campo editável para o nome do usuário,
incluindo Unicode e emoticons, com confirmação explícita por `OK`. Até a
confirmação, o valor permanece no DOM da página. Após `OK`, o adaptador
serializado envia `SET_ADVERT_NAME` ao Companion; o nome não é persistido pelo
navegador, não participa das mensagens nem do protocolo MM1.
Após o handshake, a aplicação consulta `SELF_INFO` por uma operação serial
enfileirada e mostra o nome retornado pelo firmware em destaque. O mesmo título
é atualizado quando `SET_ADVERT_NAME` confirma uma alteração.
