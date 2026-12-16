# Changelog

Este arquivo registra mudancas relevantes no software, no protocolo e na
especificacao. Mudancas de documentacao nao alteram automaticamente a versao
do software ou do protocolo.

## [Unreleased]

### WebApp — defaults AVIF e resolução

- A WebApp passa a selecionar AVIF por padrão, usa Legacy como transmissão
  inicial e mantém `128x128` como resolução inicial.
- Grayscale, RGB332, AVIF e AVIF Tiled passam a aceitar até `256x256`.
- Removido o rótulo “experimental” da opção AVIF.

### WebApp — carregamento do pipeline AVIF Tiled no Pyodide

- Incluídos no runtime browser-only os módulos `application/avif_tiled.py` e
  `application/render.py`, evitando falha de importação ao preparar imagens
  AVIF Tiled v3.
- Adicionado teste para manter esses módulos presentes na lista de assets Python
  carregados pelo Pyodide.

### Issues #83/#84 — especificação AVIF Tiled v3

- Formalizada a arquitetura de tiles AVIF independentes, packetização de bytes,
  reassembly sem dependência de codec e renderização progressiva.
- Registrados o descritor v3 de 24 bytes, o registro TL v3 de 20 bytes, flags,
  parâmetros AVIF, subsampling e vetores normativos sem alterar MM1 v1 ou
  tiled/RLE v2.
- Corrigido o limite de 4096 para 16.384 tiles, permitindo a grade 128x128 com
  tiles 1x1; documentados limites de partes, memória, sessões e quarentena.
- Implementados packetizer/reassembler de bytes, encoder/decoder progressivo
  local e integração incremental da WebApp; a validação de hardware MeshCore
  continua pendente.

### Issue #73 — contrato de codec independente do transporte

- Formalizada a separacao entre aplicacao cliente, codec, MM1, MeshCore e
  firmware/ESP32.
- Registrados explicitamente Grayscale packed (`0x01`), Grayscale16
  (`0x01` + `levels=16`) e RGB332 (`0x02` + `levels=0`).
- Documentado que o modo legado transporta bytes opacos e que o descritor v1
  conhece somente os codecs atuais.
- Classificada a extensao tiled/RLE como codec-aware, sem alterar o wire format
  MM1 v1 ou atribuir novos IDs de codec.

### Issue #74 — codec AVIF experimental standalone

- Adicionados `AvifEncoder` e `AvifDecoder` em Python usando Pillow com suporte
  AVIF nativo ou `pillow-avif-plugin`.
- Adicionados parametros explicitos de `quality`, `speed` e `subsampling`,
  validacao de entradas e erros especificos para suporte ausente ou dados
  invalidos.
- Mantido o codec isolado do MM1, sem atribuir `codec_id`, alterar o protocolo
  ou modificar o firmware MeshCore.

### Issue #75 — integração AVIF no fluxo MM1 legado

- Registrado `codec_id=0x03` para AVIF, com `levels=0`.
- Integrado o encoder/decoder AVIF ao `ImagePipeline` usando fragmentação e
  reassemblagem MM1 sem alterar os bytes AVIF.
- Mantido o descritor inline v1 fora do caminho AVIF por seu comprimento
  codificado variável; nenhum campo do header MM1 v1 foi alterado.

### Issue #76 — benchmark reproduzível de codecs

- Adicionado benchmark JSON/CSV para AVIF, RGB332 e Grayscale16 com as mesmas
  fixtures aplicáveis em `32x32`, `64x64` e `128x128`.
- Registrados parâmetros, versões, commit, bytes codificados, custo MM1,
  fragmentos, overhead, tempos de encode/decode, PSNR e SSIM.
- Mantido separado o tamanho do arquivo de entrada (`source_file_bytes`) do
  conteúdo codificado transmitido (`encoded_bytes`).

### Issue #77 — protótipo AVIF browser-only

- Adicionado protótipo de encode/decode AVIF na WebApp usando Canvas,
  `createImageBitmap` e fallback WASM pinado em `@jsquash/avif@2.1.1`, com
  validação de contêiner real e detecção experimental.
- Integrados bytes AVIF ao packetizer/reassembler MM1 via Pyodide, usando
  `codec_id=0x03`, `levels=0` e modo legado.
- Mantido o firmware e o wire format MM1 inalterados; o encoder WASM é carregado
  sob demanda somente no navegador.

### WebApp — compatibilidade de payload com receptores BLE

- Alterado o payload MM1 padrão para `143` bytes, mantendo o pacote completo
  dentro da notificação `CHANNEL_DATA_RECV` do Companion BLE com MTU 176.
- O adaptador bloqueia pacotes MM1 acima de `164` bytes quando o transporte
  local é Bluetooth.
- A recepção identifica e informa truncamento BLE antes de enviar bytes
  inconsistentes ao Pyodide.

### WebApp — seleção de Bluetooth BLE ou USB/Serial

- Adicionada seleção de transporte na página para Chrome Android com
  Web Bluetooth e para desktop com Web Serial.
- O adaptador mantém a mesma fila e as mesmas operações do Companion,
  selecionando `WebBleConnection` ou `WebSerialConnection` sem alterar o
  protocolo MM1 v1.
- Incluída detecção independente de suporte, mensagens de permissão e
  identificação do dispositivo conectado por transporte.
- A conexão BLE e o texto estão preparados para ensaio; MTU GATT, envio binário
  de imagens e entrega via rádio ainda exigem validação com hardware real.

### WebApp — ACK de imagem e hashes de caminho

- Investigado o `SendConfirmed` do Companion: ele confirma mensagens diretas,
  não fragmentos `GRP_DATA`; a UI não simula ACK de imagem nem tempo até ACK.
- Adicionados estados visuais separados para envio, aceitação local, espera
  informativa de ACK e entrega não confirmada.
- Adicionada indicação conservadora da quantidade codificada de hashes de
  caminho; rota direta, valores inválidos ou caminhos divergentes mostram
  `Hashes de caminho: não informado`.

### Issue #65 — revisão corretiva do Transmission Pacer

- Código Companion `3` deixou de ser presumido como congestionamento: erros
  `companion-error` permanecem não classificados, preservam `companionCode` e
  não alteram o pacing.
- `maxConsecutiveErrors` agora limita também novas adaptações após o limite;
  sucesso ou reset reinicia o ciclo.
- Falhas de `getWaitingMessages()` são identificadas contextualmente como
  `drain-failed` sem substituir ou descartar o erro original.
- A WebApp mantém `FIXED` como estratégia operacional padrão; `JITTER` e
  `ADAPTIVE` permanecem disponíveis pela API interna do adaptador.

### Issue #65 — Transmission Pacer

- Adicionado `web/src/transmission-pacer.js` com estratégias `FIXED`, `JITTER`
  e `ADAPTIVE`, validação de configuração, backoff limitado, recuperação
  gradual, reset e diagnóstico local.
- Integrado o pacing ao ciclo serial sem manter a fila bloqueada durante a
  espera; a recepção e a drenagem `MsgWaiting` permanecem intercaladas.
- Mantidos os estados locais de aceitação e a distinção explícita de que `OK`
  do Companion não confirma entrega RF; ACK, retransmissão e confiabilidade
  fim a fim permanecem fora do escopo.

### Issue #65 — Fase 1: ciclo serial de envio e recepção

- Timeouts de operações comuns (`sendText`, canais, nome do dispositivo e
  `SELF_INFO`) agora invalidam a conexão física da geração correspondente,
  rejeitam operações pendentes e aguardam o fechamento antes de reconectar.
- Cada comando `sendChannelData()` agora ocupa a fila serial individualmente;
  o intervalo baseline de 2 segundos ocorre fora da fila.
- Mensagens pendentes podem ser drenadas entre fragmentos sem concorrência de
  comandos incompatíveis.
- Adicionados estados locais de submissão, aceitação pelo Companion,
  cancelamento, desconexão, falha e entrega não confirmada.
- Preservado o código bruto de erro do Companion e adicionados cancelamento
  cooperativo e invalidação da conexão em timeout.
- Adicionado botão de cancelamento e diagnóstico que não confunde aceitação
  local com entrega fim a fim.
- Filas e operações antigas agora são invalidadas por geração de conexão;
  contadores distinguem comandos enfileirados, iniciados e aceitos.
- Timeouts fecham a fila imediatamente antes de propagar o erro, impedindo que
  uma operação pendente avance enquanto a promise subjacente ainda pode estar
  ativa. A reconexão aguarda o fechamento da conexão anterior.
- Ampliada a cobertura para drenagem concorrente, notificações coalescidas,
  texto durante TX, reconexão rápida, callbacks com exceção e cancelamento
  anterior ao primeiro pacote.
- ACK/NACK, retransmissão e route learning permanecem fora desta fase.

### Issue #65 — auditoria técnica da Fase 0

- Documentada a semântica de `sendChannelData()` como aceitação local do
  Companion, sem confirmação de entrega fim a fim.
- Confirmados os limites de `GRP_DATA`, `ERR_CODE_TABLE_FULL`, a semântica
  direcional de `pathLen` e a ausência dos bytes do caminho nos frames recebidos.
- Bloqueado o reverse-path learning na API atual, sem simular rotas a partir de
  `pathLen`.
- Registradas as limitações da fila serial, hipóteses pendentes e ensaios que
  exigem hardware em `docs/issue-65-audit.md`.

### Auditoria Issue #60

- Corrigido o encoder RLE para produzir o vetor canônico misto definido pela
  issue.
- Ampliados os testes de limites, aleatoriedade, determinismo, geometria RGB e
  níveis grayscale.
- Corrigido o fixture do teste RGB `62x64`, que fornecia bytes além do tamanho
  declarado.
- Adicionado benchmark standalone com tempos medidos, expansão, imagens
  completas/parciais e relatório em `docs/issue-60-audit.md`.
- Confirmado que framing tiled, reassemblagem progressiva e alteração do
  Transmission Descriptor continuam fora desta etapa.

### Issue #60 — framing tiled progressivo

- Especificada a alternativa A: um pacote MM1 por parte de tile, preservando o
  cabeçalho MM1 v1 e o CRC existentes.
- Adicionado descritor tiled v2 com comprimento comprimido, geometria da grade,
  codec e compressão explícitos.
- Adicionados fragmentação real, reassembly independente por tile, duplicatas,
  validação de cobertura, timeout por tile e callbacks de renderização local.

### Issue #60 — registros tiled empacotados

- Evoluído o registro `TL` para v2 com `data_length` explícito.
- Permitidos múltiplos registros de tiles na mesma mensagem MM1.
- Alterado o payload tiled padrão para 144 bytes, respeitando o limite
  conservador de 165 bytes do `GRP_DATA`.
- Integrado o packetizer tiled real à WebApp, com modo `Tiled RLE`,
  estimativas de overhead, ocupação e tiles completos.

### WebApp — transmissão inicial de imagens MM1

- Adicionado upload, preview, seleção de codec, dimensões, níveis, payload e
  modo de transmissão na interface.
- Integrados o codec e o protocolo Python existentes no navegador via Pyodide,
  sem reescrever os módulos de `src/meshmedia_lab`.
- Adicionadas estimativa de bytes/fragmentos, envio por `sendChannelData()` com
  `data_type=0xFFFF` e recepção/reassemblagem/decodificação local.
- Alinhados texto e imagem ao `channelIdx` numérico atual do seletor; o
  receptor agora diagnostica a chegada de datagramas binários por canal sem
  tratá-los como mensagens de texto.
- Adicionada uma leitura inicial da fila de mensagens ao conectar o receptor,
  além da leitura disparada por `MsgWaiting`.
- Mantidos FEC, retransmissão, transmissão progressiva e validação com hardware
  físico fora desta etapa.
- Adicionado intervalo operacional de 2 segundos entre pacotes enviados e
  contador/barra de progresso de confirmações do Companion.

### WebApp — diagnóstico e recepção de imagens

- Adicionado painel persistente com metadados recebidos no primeiro pacote
  válido, identificador, codec, resolução, versão, tipo de mídia, flags,
  payload e horários locais da recepção.
- O receptor passou a validar e deduplicar cada fragmento uma vez e somente
  reassemblar/decodificar quando todos os fragmentos únicos estiverem
  presentes.
- Adicionado diagnóstico de inatividade com fragmentos faltantes e
  coalescimento das notificações `MsgWaiting` durante a drenagem serial.
- Mantidos FEC, retransmissão e recuperação de perdas fora desta etapa.
- Quando possível, a recepção incompleta agora exibe uma prévia local com
  áreas sem dados preenchidas em preto e estado explicitamente incompleto.

### WebApp — ajuda contextual dos parâmetros

- Adicionados tooltips nativos e indicação visual de ajuda nos parâmetros de
  envio e nos metadados da recepção, explicando codec, dimensões, níveis,
  payload/MM1, transmissão e fragmentação.

### Documentação por área

- Adicionado `src/meshmedia_lab/codec/README.md` com o contrato dos codecs,
  exemplos de API, limites e links para testes.
- Criado no README raiz um índice de READMEs da WebApp, codec, aplicações
  locais e experimentos.

### WebApp — identificação visual local

- Adicionado campo destacado no topo para editar o nome do usuário, com suporte
  a Unicode e emoticons.
- Adicionado botão `OK` para gravar o nome no firmware Companion com
  `SET_ADVERT_NAME`; o nome não entra nas mensagens, no transporte ou no wire
  format MM1.
- O nome retornado pelo firmware via `SELF_INFO` agora aparece como título
  destacado e é atualizado após uma gravação confirmada.

### WebApp USB/serial — versão inicial `0.1.0`

- Versionada a PoC browser-only de conexão ao MeshCore Companion por
  Web Serial/USB e troca de mensagens de texto.
- Documentadas as execuções por `python3 -m http.server` e Docker Compose.
- Adicionados `web/Dockerfile` e `web/docker-compose.yml` para servir os assets
  estáticos sem backend ou acesso serial no container.

### WebApp browser-only — atualização documental do SDD

- Consolidada a arquitetura-alvo como WebApp estática em GitHub Pages/HTTPS,
  com conexão direta Web Serial/USB ao MeshCore Companion.
- Registrada como regra explícita a reutilização do codec Python existente sem reescrita ou alteração; Pyodide/WebAssembly permanece hipótese a validar em prova de conceito.
- Definida a sequência incremental de validação USB/serial, runtime do codec e
  integração MM1, sem declarar a integração MeshCore implementada.

### WebApp browser-only — PoC BLE/texto (substituída)

- Adicionada a página estática em `web/`, isolada dos módulos Python, com
  detecção de contexto seguro/Web Bluetooth, conexão ao Companion, listagem de
  canais e envio/recepção de mensagens de texto.
- Fixada a avaliação inicial de `@liamcottle/meshcore.js` na versão `1.15.1`,
  sem usar o envio de texto para transportar bytes MM1.
- Adicionado workflow de publicação do diretório `web/` no GitHub Pages.
- Essa variante foi substituída pelo caminho USB/serial; não há validação BLE
  com hardware real, codec
  browser, transporte binário, MM1, FEC ou transmissão de imagens.

### WebApp browser-only — PoC USB/serial

- Alterado o caminho primário da PoC para Web Serial/USB após a validação
  operacional do transporte serial: `navigator.serial` e
  `WebSerialConnection` a 115200 baud.
- Mantido o mesmo fluxo de canais e mensagens de texto, sem alterar codec,
  protocolo MM1 ou transporte binário.
- Serializadas no adaptador as operações de canais, envio e leitura automática
  de mensagens para evitar concorrência no enlace do Companion.
- Web Bluetooth permanece somente como alternativa futura nesta etapa.

### Issue #24 — harness experimental CRC/FEC

- Especificado o executor reproduzivel para comparar CRC-only, CRC+RS e RS-only.
- Registrado o ADR 0006, mantendo o RS-only isolado e sem alterar o wire format
  MM1 v1, o cabecalho ou o CRC.
- Definidas fixtures deterministicas, seeds, matriz de 9.450 execucoes e
  metricas de mensagens enviadas, recebidas e necessarias para conclusao.
- Implementado o harness local com resultados JSON/JSONL/CSV, graficos SVG,
  comparacao visual e uso da fixture existente
  `test-images/256x256/cat.jpeg`.
- Adicionado viewer local com fallback HTTP padrão quando `tkinter` não está
  disponível, incluindo execução de células selecionadas e escala pixelada.
- Otimizadas operações equivalentes de GF(256) no Reed-Solomon sem alterar
  vetores, limites ou semântica do decoder.
- Executada a matriz completa com 9.450 células; o relatório final registra
  taxa agregada de reconstrução integral de 42,53% na simulação local e
  separa resultados de CRC-only, CRC+RS e RS-only.

### FEC no pipeline TX/RX — Issues #21 e #22

- Adicionada a preparacao de transmissoes FEC em blocos, usando exclusivamente
  `FecConfig`, `FecEncoder`, `EncodedBlock` e `FecBlockMetadata` existentes.
- Adicionados frames `FC` autoidentificados e `FLAG_FEC=0x08` como extensao
  opt-in. O header MM1 v1 de 19 bytes, o CRC-16/CCITT-FALSE, o descritor v1 e
  o caminho legado permanecem inalterados.
- O TX agora pode gerar simbolos de origem e reparo explicitamente com
  Reed-Solomon, incluindo bloco, simbolo, configuracao, comprimento original e
  padding.
- O RX agrupa simbolos, transforma perdas/rejeicoes de CRC em erasures e
  recupera os bytes antes de decodificar grayscale ou RGB332.
- Adicionados testes unitarios de particionamento, padding, frames e
  reassemblagem, alem de testes de pipeline e TX/RX UDP com perdas para os dois
  codecs.
- A configuracao FEC continua experimental; nenhuma configuracao RS foi
  escolhida como recomendacao de producao e retransmissao seletiva permanece
  fora do escopo.

### Reed-Solomon — Issue #20

- Implementado `ReedSolomonEncoder` e `ReedSolomonDecoder` como algoritmo FEC
  standalone sobre `GF(2^8)`, com simbolos de um byte, polinomio primitivo
  `0x11D`, `n <= 255` e sem interleaving.
- Adicionados testes para os experimentos RS(32,28), RS(32,24) e RS(32,20),
  vetor independente, padding, erasures, erros desconhecidos e limites
  `2e + s <= n-k`.
- Mantida a separacao entre Reed-Solomon, CRC-16/CCITT-FALSE, MM1 v1 e
  transportes; nenhuma integracao ou alteracao no wire format foi feita.
- Nenhuma dependencia externa foi adicionada.

### Correcao documental apos PR #43

- Atualizado `docs/implementation-status.md` para refletir que o Transmission Descriptor inline esta implementado e integrado ao `master` pela PR #43.
- Atualizada a verificacao da implementacao para identificar a PR mergeada, seu merge commit e os resultados de teste registrados na propria PR.
- Atualizado o estado do ADR 0004 para implementado/integrado, sem alterar o contrato tecnico aprovado.
- Issues #17, #18 e #5 foram encerradas apos revisao das evidencias da PR #43.

### Documentacao

- Documentado o contrato inline v1 e a decisao de compatibilidade no ADR 0004,
  substituindo de forma rastreavel a proposta preliminar da Etapa A.
- Alinhado o perfil de transmissão, a matriz de implementação e o experimento
  RGB332 para distinguir claramente os limites grayscale `128x128` e RGB332
  `64x64`, além do estado do registro `codec=0x02`.
- Esclarecido que o executor RGB332 específico não representa um framework geral
  de benchmarks.
- Registrado o contrato experimental isolado do RGB332 da Issue #38, sem alteracao do envelope MM1 v1.

- Registrado no SDD o objetivo arquitetural de uma aplicação web local TX/RX, com duas instâncias seriais independentes, estimativa de transmissão e reconstrução visual; criada a Issue #39 para acompanhar sua evolução.
- Atualizada a arquitetura e a ordem de trabalho para manter a aplicação web como objetivo futuro, dependente da validação do transporte MeshCore.

- Adicionada a matriz de rastreabilidade entre SDD e implementacao.
- Adicionada documentacao de CRC, FEC, Reed-Solomon e plano de afericao.
- Adicionada referencia visual e tecnica do formato de pacote MeshCore.
- Adicionada bibliografia com artigos, padroes e fontes de parametrizacao.
- Adicionados registros de decisao para CRC e Reed-Solomon.
- Adicionado o perfil explicito de transmissao em `docs/transmission-profile.md`.
- Adicionada a proposta de Transmission Descriptor inline em
  `docs/transmission-descriptor.md`.
- Adicionada a matriz de experimentos locais e de radio em
  `docs/experiment-matrix.md`.
- Atualizada a arquitetura com as sequencias de pacotes legado e com descritor.
- Registrada como decisão de transporte pendente a comparação entre `GRP_DATA`,
  `TXT_MSG` e `RAW_CUSTOM` para um canal MeshCore privado.
- Registrados na matriz os resultados dos testes manuais TX/RX UDP para imagens
  `64x64` e `32x32`.
- Adicionado o ADR 0003 com a aprovacao do RGB332 e a baseline sem FEC para
  futuras comparacoes com Reed-Solomon.

### Especificacao

- SDD `0.5.0-draft`: extensao opt-in INLINE_DESCRIPTOR (`0x04`), marcador `TD`,
  corpo fixo big-endian de 16 bytes, encoded_length uint32 obrigatorio e
  comparacao dos metadados duplicados com o header. Nenhuma mudanca nos bytes
  legados, offsets do header MM1 v1 ou CRC-16/CCITT-FALSE.
- Atualizada a revisao do SDD para `0.4.0-draft`, com quantizacao,
  reconstrução, limites e metricas do experimento RGB332.
- Aprovado o registro RGB332 `0x02` no MM1 v1 sem alterar o cabecalho, usando
  `levels=0` para indicar profundidade fixa `3/3/2`.
- Registradas as execucoes `32x32`/16 mensagens e `64x64`/64 mensagens como
  baseline `fec_algorithm=none` para futuras comparacoes FEC/RS.
- Estabelecida a revisao `0.2.0-draft` do SDD.
- Registrada a matriz experimental RS(32,28), RS(32,24) e RS(32,20).
- Separados os estados implementado, parcial, proposto e planejado.
- Estabelecida a revisao `0.3.0-draft` do SDD.
- Mantido o wire format MM1 v1, com proposta de descritor compacto no primeiro
  payload e sem criacao de protocolo v2.
- Definido o contrato documental abstrato de FEC, sem implementacao de
  Reed-Solomon.
- Registrado o limite inicial proposto de 128 x 128 e a ausencia de presets.

### Implementacao

- Implementado o contrato abstrato de FEC da Issue #19 em
  `src/meshmedia_lab/fec/`, com configuracao imutavel, simbolos, blocos,
  resultados, protocolos separados e validacoes cobertas por fake; nenhum
  algoritmo FEC ou integracao MM1 foi adicionada.
- Implementados modelo/parser puro do descritor, fragmentacao opt-in,
  reassemblagem fora de ordem limitada, validacao estrita e rejeicao terminal
  de descritores inconsistentes, com integracao aos dois codecs, pipeline e
  TX/RX locais (`--transmission-mode legacy|descriptor`; legado default).
- Adicionados vetores fixos, falhas de parsing/metadata/comprimento, duplicatas,
  limites de payload, CRC e ensaios TX/RX UDP sem produzir imagem em falhas.
- Ampliada a cobertura automatizada para dimensões zero e negativas, entradas
  inválidas grayscale, limites RGB332, dimensões independentes e transmissão
  MM1 RGB332 em `64x64`.
- Adicionados encoder, decoder, testes e benchmark do experimento RGB332
  isolado; depois da validacao visual, RGB332 foi aprovado como codec da
  implementacao de referencia.
- Adicionados TX/RX UDP locais separados para a validacao visual RGB332, sem
  reutilizar ou alterar o pacote MM1 v1.
- Adicionada a selecao `--codec grayscale|rgb332` aos aplicativos MM1 locais,
  preservando grayscale como default e usando `levels=0` para RGB332.
- Na revisao historica do experimento RGB332, FEC e descritor ainda nao tinham
  codigo; o harness adicional RGB332 permanece experimental. A implementacao
  posterior do descritor esta registrada acima; FEC continua sem codigo.
- Aplicado ao grayscale o limite independente de `1..128` pixels para largura e
  altura, com testes para limites, dimensoes nao quadradas e rejeicao de valores
  acima do perfil.
- Mantidos inalterados o cabecalho MM1 v1, seus campos e o CRC-16/CCITT-FALSE.

## [0.1.0] - baseline atual

- Codec grayscale packed.
- Fragmentacao e reassemblagem de pacotes.
- CRC-16/CCITT-FALSE por pacote.
- Simulacao local de perda e corrupcao independente.
- Transporte UDP e aplicacoes locais TX/RX.

Esta versao ainda nao possui uma tag Git de release. O bloco representa a
versao declarada atualmente em `pyproject.toml` e no pacote Python.
