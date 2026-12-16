# Status de implementacao

Este documento relaciona a especificacao do laboratorio com o comportamento
efetivamente existente no repositorio. O SDD pode descrever capacidades futuras,
mas esta matriz e a referencia para distinguir proposta, plano e implementacao.

## Linha de base

| Item | Valor |
|---|---|
| Versao do software | `0.1.0` |
| Versao do protocolo binario | `1` |
| Revisao do SDD | `0.9.4-draft` |
| Conformidade | Parcial |
| Ultima revisao | 2026-12-16 |

As versoes do software estao declaradas em `pyproject.toml` e
`src/meshmedia_lab/__init__.py`. A versao do protocolo e declarada por
`PROTOCOL_VERSION` em `src/meshmedia_lab/media.py` e transportada no cabecalho
dos pacotes.

## Status utilizados

| Status | Significado |
|---|---|
| Implementado | Existe codigo, teste automatizado e comportamento documentado. |
| Parcial | Existe codigo, mas ele cobre apenas parte do requisito. |
| Experimento standalone | Existe codigo e teste isolado, sem integracao de protocolo ou transporte. |
| Proposto | Existe uma decisao ou desenho tecnico, mas nao existe implementacao. |
| Planejado | Foi identificado como trabalho futuro, sem desenho fechado. |
| Futuro | Visao de longo prazo fora da etapa atual, sem autorizacao de implementacao. |
| Obsoleto | Foi substituido por outra decisao ou abordagem. |

Uma capacidade somente pode ser marcada como implementada quando codigo, testes
e documentacao estiverem coerentes. Uma referencia no SDD, por si so, nao prova
que a capacidade existe.

## Matriz de rastreabilidade

| Capacidade | SDD | Status da especificacao | Status no codigo | Evidencia |
|---|---|---|---|---|
| Codec grayscale packed | Secoes 4, 13 e 24 | Baseline | Implementado | `src/meshmedia_lab/codec/`, `tests/unit/test_codec.py` |
| Fragmentacao de payload | Secoes 6, 7 e 24 | Baseline | Implementado | `src/meshmedia_lab/protocol/fragmenter.py`, testes de protocolo |
| Reassemblagem fora de ordem | Secoes 7 e 24 | Baseline | Implementado | `src/meshmedia_lab/protocol/reassembler.py` |
| Pacote binario atual | Secoes 18 e 19 | Baseline experimental | Implementado | `src/meshmedia_lab/protocol/packet.py` |
| CRC-16/CCITT-FALSE | Secao 8 | Decisao atual | Implementado | `src/meshmedia_lab/protocol/crc.py`, vetor `0x29B1` |
| Transporte UDP local | Secoes 13 e 20 | Baseline de laboratorio | Implementado | `src/meshmedia_lab/transport/udp.py`, testes de integracao |
| Simulacao de perda independente | Secao 11 | Parcial | Implementado | `src/meshmedia_lab/simulation/channel.py` |
| Perda em rajadas, latencia e jitter | Secao 11 | Planejado | Nao implementado | Sem suporte no simulador atual |
| FEC standalone | Secao 9.3 | Experimento standalone | Implementado | Reed-Solomon funcional; `src/meshmedia_lab/fec/reed_solomon.py` |
| Reed-Solomon | Secao 10 e Fase 5 | Experimento standalone | Implementado | `ReedSolomonEncoder`, `ReedSolomonDecoder` e `tests/unit/test_reed_solomon.py` |
| Parametrizacao RS experimental | Secao 10 e Fase 5 | Experimento standalone | Parcial | RS(32,28), RS(32,24), RS(32,20) e vetores unitarios; sem executor geral |
| Interface abstrata FEC | Issue #19 / `docs/error-control.md` | Contrato implementado | Implementado | `src/meshmedia_lab/fec/contract.py`, `tests/unit/test_fec.py` |
| Preparacao de blocos FEC no TX | Issues #21/#22 | Integracao local opt-in | Implementado | `src/meshmedia_lab/fec/transmission.py`, `tests/unit/test_fec_transmission.py` |
| Frames FEC no MM1 | Issues #21/#22 | Extensao experimental opt-in | Implementado | `FLAG_FEC=0x08`, `protocol/fec.py`, `tests/unit/test_fec_protocol.py` |
| Recuperacao FEC no RX | Issue #22 | Integracao local opt-in | Implementado | `FecReassembler`, pipeline e testes UDP |
| ACK, NACK e retransmissao | Secao 9.2 e Fase 6 | Planejado | Nao implementado | Sem mensagens de controle |
| Transmissao progressiva | Secao 5 e Fase 8 | Planejado | Nao implementado | Codec atual gera uma representacao unica |
| Integracao MeshCore | Secao 17 e Fase 9 | Planejado | Nao implementado | Sem adaptador; limites em `docs/meshcore-reference.md` |
| Perfil de transmissao parametrizado | Etapa A | Proposto | Nao implementado | `docs/transmission-profile.md`; sem presets no codigo |
| Transmission Descriptor inline | Issue #17 / ADR 0004 | Contrato v1 definido | Implementado e integrado ao master pela PR #43 | `protocol/descriptor.py`, fragmenter/reassembler, TX/RX, `tests/unit/test_descriptor.py`, `tests/integration/test_descriptor_apps.py` |
| Codec RGB332 | Issue #38 / Fase 7 | Aprovado | Implementado | `src/meshmedia_lab/codec/rgb332.py`, testes unitarios, pipeline e aplicativos locais |
| Registro RGB332 no MM1 v1 | Issue #38 / Fase 7 | Aprovado sem alterar layout | Implementado | `media.py` (`codec=0x02`, `levels=0`), `packet.py`, testes UDP locais |
| Contrato codec/MM1 independente do transporte | Issue #73 | Contrato documentado | Implementado | `docs/transmission-profile.md`, `docs/architecture.md`, `src/meshmedia_lab/codec/README.md`, `tests/unit/test_codec_contract.py` |
| Codec AVIF de referencia | Issue #74 | Experimental, standalone | Implementado | `src/meshmedia_lab/codec/avif.py`, `tests/unit/test_avif.py`, extra `avif` |
| Integracao AVIF no MM1 legado | Issue #75 | Codec registrado, descritor v1 fora do escopo | Implementado | `media.py` (`codec=0x03`, `levels=0`), `application/pipeline.py`, `tests/integration/test_pipeline.py` |
| Benchmark AVIF/RGB332/Grayscale16 | Issue #76 | Benchmark local reproduzivel | Implementado | `benchmarks/avif_comparison.py`, `docs/avif-benchmark.md`, `tests/unit/test_avif_benchmark.py` |
| Protótipo AVIF browser-only | Issue #77 | Canvas nativo com fallback WASM experimental | Implementado parcialmente | `web/src/avif-browser.js`, `web/src/pyodide-codec.js`, `web/test/avif-browser.test.js`; compatibilidade física/browser ainda pendente |
| RLE byte-oriented standalone | Issue #60 | Formato experimental definido | Implementado standalone | `codec/rle.py`, `tests/unit/test_rle_tiles.py`, `docs/issue-60-audit.md` |
| Extração de tiles 16x16 | Issue #60 | Utilitário experimental | Implementado standalone | `codec/tiles.py`, `tests/unit/test_rle_tiles.py` |
| Framing/reassembly tiled | Issue #60 | Extensão tiled v2 com registros empacotados especificada em `docs/tiled-transmission.md` | Implementado localmente | `protocol/tiled.py`, testes unitários, integração do pipeline e WebApp |
| Limite de 256 x 256 nos codecs | Ordem de trabalho / Etapa B | Implementado | Implementado | `media.py`, codecs, descritor e testes unitários |
| Matriz de experimentos | Etapa A / Issue #24 | Executado localmente | Implementado | `experiments/issue-24/reports/final-analysis.md`, 9.450 resultados |
| Fixtures deterministicas da Issue #24 | Issue #24 | Especificado | Implementado | `benchmarks/issue24/fixtures.py`, testes de seed/paleta e manifest |
| Executor geral CRC/FEC | Issue #24 / Etapa D | Executado localmente | Implementado experimentalmente | `benchmarks/issue24/`, 9.450 resultados brutos e resumo |
| Harness RS-only | Issue #24 | Isolado, sem MM1 v1 | Implementado | `benchmarks/issue24/strategies.py`, sem `Packet` ou CRC |
| Metricas de mensagens e conclusao | Issue #24 | Especificado | Implementado | `benchmarks/issue24/runner.py`, JSON/CSV e testes |
| Comparacao visual Issue #24 | Issue #24 | Especificado | Implementado | `benchmarks/issue24/viewer.py`, viewer local com nearest-neighbor |
| WebApp browser-only TX/RX | SDD seção 29 / Issue #39 | PoC serial/Bluetooth/texto/imagem definida | Parcial | `web/` PoC `0.1.0` com Pyodide (`web/src/pyodide-codec.js`), codec/protocolo Python, preparação/estimativa MM1, payload padrão BLE-safe de 143 bytes, tooltips de parâmetros, dados binários de canal, metadados da primeira mensagem, diagnóstico com data/hora, sessão/deduplicação (`web/src/incoming-image-session.js`) e reassemblagem após todos os fragmentos, referência numérica do canal selecionado, `SELF_INFO`/`SET_ADVERT_NAME`, seleção Web Serial/Web Bluetooth, canais e Docker Compose; sem hardware validado, FEC ou retransmissão |
| Especificação AVIF Tiled v3 | Issue #83 | Formalizada em `docs/avif-tiled-v3.md`; wire format novo separado de v1/v2 | Implementado | Descritor v3, TL v3, limites, sessões, subsampling, vetores e compatibilidade documentados |
| Packetização e reassembly AVIF Tiled v3 | Issue #84 | Contrato v3 implementado | Implementado localmente | `protocol/avif_tiled.py`, testes normativos de framing, ordem, duplicatas, conflitos, limites, quarentena e CRC |
| Codec e renderização progressiva AVIF Tiled v3 | Issue #84 | Tiles AVIF independentes e entrega progressiva | Implementado localmente | `application/avif_tiled.py`, `application/render.py`, testes dos quatro subsamplings e pipeline local; hardware MeshCore não validado |
| WebApp AVIF Tiled v3 | Issue #84 | Encoder Canvas/WASM + framing Pyodide | Parcial | `web/src/app.js`, `web/src/pyodide-codec.js`; carregamento/sintaxe e testes JS locais, sem teste físico BLE/Companion |
| Auditoria técnica da Issue #65 | Issue #65 / Fase 0 | Fatos, hipóteses e validações separados | Implementado documentalmente | `docs/issue-65-audit.md`; `sendChannelData()` confirma apenas resposta local, path completo não é exposto no recebimento e reverse-path permanece bloqueado |
| Transmission Pacer da Issue #65 | Issue #65 / Fase 1 | FIXED, JITTER e ADAPTIVE com sinais locais conservadores | Implementado | `web/src/transmission-pacer.js`, `web/test/transmission-pacer.test.js`; sem dependência de ACK ou entrega remota |
| ACK de imagem e indicação de caminho | Issue #65 / WebApp | Investigado; ACK de aplicação indisponível para `GRP_DATA` | Parcial | `web/src/meshcore-delivery.js`, `docs/issue-65-audit.md`; `SendConfirmed` é ACK de mensagem direta, não associável aos fragmentos MM1 |
| Ciclo de transporte da Issue #65 | Issue #65 / Fase 1 | Envio, recepção e pacing intercalados, sem confirmação fim a fim | Implementado parcialmente | `web/src/meshcore-adapter.js`, `web/src/serial-operation-queue.js` e `web/src/transmission-pacer.js`; seleciona Web Serial ou Web Bluetooth, enquanto ACK/NACK, retransmissão e entrega confirmada continuam ausentes |

## Comportamento atual

O MVP local atualmente funciona desta forma:

1. O TX seleciona grayscale ou RGB332; grayscale permanece o default. RGB332
   usa um byte por pixel e metadata com `codec=0x02` e `levels=0`.
2. O `Fragmenter` divide os bytes em payloads de tamanho configuravel. O
   padrao e 64 bytes e o limite do campo e 255 bytes.
3. Cada `Packet` serializa um cabecalho de 19 bytes, o payload e um CRC de
   2 bytes. O CRC cobre o cabecalho e o payload.
4. O receptor valida o pacote antes de entrega-lo ao reassembler.
5. O reassembler exige todos os fragmentos para concluir a imagem. Nao ha
   recuperacao de fragmentos ausentes.
6. O simulador atual pode descartar um pacote ou alterar um bit de um pacote,
   usando uma semente para permitir repeticao do experimento.
7. Grayscale, RGB332 e AVIF/AVIF Tiled aceitam dimensoes independentes em
   `1..256`.

Consequentemente, uma perda ou uma corrupcao detectada pelo CRC torna a
transmissao incompleta no caminho legado. Quando `FLAG_FEC=0x08` e usado, o
`FecReassembler` agrupa os frames por bloco e simbolo, infere erasures
ausentes, chama o decoder FEC e somente entrega os bytes ao codec quando todos
os blocos foram recuperados. O modo FEC continua experimental e opt-in; nao ha
ACK/NACK nem retransmissao.

O modo legado continua default. O modo `descriptor` usa flag `0x04` em todos os
pacotes e prefixo `TD | 16 | corpo v1` no fragmento zero. O modelo/parser valida
metadados e comprimento, o reassembler limita dados fora de ordem e rejeita
inconsistencias sem fallback; TX/RX locais e pipeline aceitam os dois modos.
O modo FEC usa adicionalmente `FLAG_FEC=0x08` e frames `FC` repetidos por
simbolo; o corpo do descritor permanece sem campos FEC. Testes fixam os bytes
legados, o CRC, o descritor e a extensao FEC. A PR #43 integrou o descritor ao
master; as Issues #17, #18 e #5 foram encerradas apos a revisao das evidencias
do merge.

Na WebApp, o primeiro pacote MM1 válido abre uma sessão de recepção e seus
metadados ficam visíveis no painel de imagem. Os pacotes seguintes são
validados uma vez e indexados por `fragment_number`; duplicatas não aumentam a
contagem. A decodificação só é tentada quando todos os fragmentos únicos estão
presentes. A interface registra data/hora local no diagnóstico e, após 15
segundos sem novos pacotes, informa a inatividade e os fragmentos faltantes.
Quando o tamanho do fragmento pode ser inferido, o runtime usa o codec Python
existente para gerar uma prévia com bytes ausentes zerados; a tela marca a
prévia como incompleta. Isso melhora o diagnóstico de perda, mas não implementa
recuperação, exportação da prévia ou retransmissão.

## Propostas que ainda nao sao protocolo

O SDD ainda apresenta ACK/NACK e formatos adicionais como possibilidades de
projeto. Eles nao fazem parte do protocolo binario versao 1. A extensao FEC
experimental agora implementada e uma capacidade opt-in que exige TX/RX
atualizados; ela nao altera o caminho legado nem deve ser tratada como
interoperabilidade transparente.

`FLAG_FEC=0x08` e reservado para a extensao experimental atual. A flag
`INLINE_DESCRIPTOR=0x04` continua exclusiva do Transmission Descriptor e nao
foi reutilizada.

O ADR 0004 registra explicitamente a extensao opcional do descritor, sem mudar
os bytes legados, o cabecalho de 19 bytes ou o CRC. O envio estendido exige RX
atualizado; nao existe negociacao automatica. Futuras alteracoes dessa extensao
continuam sujeitas a especificacao e testes de compatibilidade.

## Verificacao da PR #43 (2026-11-24)

A implementacao do descritor foi integrada ao `master` pela PR #43, merge commit
`6173befa6daf67625e21e0eed3c866b2c424253d`, a partir da branch
`feature/transmission-descriptor` (`a7f05f2`). A PR registra a execucao local da
suite e os resultados abaixo. As Issues #17, #18 e #5 foram encerradas apos
revisao das evidencias e do estado integrado.

```bash
PYTHONPATH=src:. python3 -m unittest discover -s tests -p 'test_*.py' -v
```

Resultado: 73 testes executados com sucesso, incluindo processos TX/RX UDP
independentes e comparacao de todos os pixels reconstruidos, ambos os codecs,
vetores fixos e permutacoes com seed 17. Os vetores CRC legados tambem foram
conferidos com `binascii.crc_hqx(..., 0xffff)` da biblioteca padrao.
Uma execucao intermediaria detectou erro na formatacao dos novos logs; ele foi
corrigido e a suite completa foi reexecutada.

`git diff --check`: sem problemas. Comandos opcionais tentados:

```bash
python3 -m pytest -q
ruff check .
```

Indisponiveis: `No module named pytest` (exit 1) e `ruff: comando nao encontrado`
(exit 127). Nenhuma dependencia foi adicionada/instalada. Sem ensaio MeshCore,
radio ou FEC; resultados anteriores do benchmark RGB332 nao foram reproduzidos
nem alterados.

## Verificacao da Issue #20 (2026-11-25)

A implementacao standalone foi validada sem alterar o protocolo MM1 v1, o
cabecalho, o descritor ou o CRC. Os testes cobrem vetores independentes,
codificacao dos tres tamanhos experimentais, padding, erasures, erros
desconhecidos, combinacoes no limite `2e + s <= n-k`, falhas acima do limite,
indices duplicados e compatibilidade com os protocolos FEC.

```bash
PYTHONPATH=src:. python3 -m unittest discover -s tests -p 'test_*.py'
python3 -m pytest -q
ruff check src/meshmedia_lab/fec tests/unit/test_reed_solomon.py
```

Resultado registrado: 104 testes passaram no `unittest`, 104 testes passaram
no `pytest` e a verificacao Ruff da camada FEC passou. Nao foi adicionada
dependencia externa. A execucao global do Ruff ainda possui apontamentos
preexistentes fora da camada desta Issue.

## Verificacao das Issues #21 e #22 (2026-11-25)

A preparacao FEC, os frames opt-in, a recuperacao no RX e os caminhos locais
foram implementados sem alterar os vetores legados do MM1 v1. A extensao usa
`FLAG_FEC=0x08` e frames `FC`; o header, o CRC e o descritor v1 permanecem
inalterados.

```bash
PYTHONPATH=src:. python3 -m unittest discover -s tests -p 'test_*.py'
python3 -m pytest -q
ruff check src/meshmedia_lab/fec \
  src/meshmedia_lab/protocol/fec.py \
  src/meshmedia_lab/protocol/__init__.py \
  src/meshmedia_lab/application/pipeline.py \
  apps/local/tx.py apps/local/rx.py \
  tests/unit/test_fec_transmission.py tests/unit/test_fec_protocol.py \
  tests/integration/test_pipeline.py tests/integration/test_local_apps.py
git diff --check
```

Resultado: 122 testes passaram; a verificacao Ruff dos arquivos da entrega
passou; `git diff --check` nao encontrou problemas. Os testes cobrem
grayscale, RGB332, blocos multiplos, padding, perdas, rejeicoes por CRC,
falha por simbolos insuficientes, modo descriptor e TX/RX UDP local.
`python3 -m pytest -q` tambem passou com 122 testes e 336 subtests, com um
warning de deprecacao originado pelo plugin `anyio`.

As configuracoes RS(32,28), RS(32,24) e RS(32,20) foram exercitadas no
pipeline sem declarar nenhuma como recomendada para producao. Nenhum teste de
MeshCore ou radio real foi executado. A verificacao global do Ruff ainda possui
29 apontamentos preexistentes fora dos arquivos desta entrega.

## Como atualizar a matriz

Toda mudanca que alterar o comportamento deve atualizar, na mesma revisao:

- o codigo ou teste correspondente;
- a secao do SDD afetada;
- o status nesta matriz;
- a versao do software ou do protocolo, quando aplicavel;
- o `CHANGELOG.md`.

Uma mudanca apenas editorial nao altera a versao do software nem a versao do
protocolo. Ela deve atualizar a revisao do SDD ou o changelog documental.

## Verificacao do framing tiled da Issue #60

O descritor v2 e os registros `TL` preservam o envelope MM1 v1 e foram
integrados ao pipeline local. A suite inclui os 149 testes historicos mais onze
testes tiled novos. O teste local usa mensagens MM1 serializadas em memoria;
nao ha adaptador ou medicao de hardware MeshCore.

O packetizer tiled atual empacota múltiplos registros por mensagem e usa 144
bytes como padrão. A WebApp possui o modo `Tiled RLE`, prepara os mesmos
pacotes Python via Pyodide e expõe bytes transmitidos, overhead, ocupação,
quantidade de tiles e progresso de tiles completos.


## Diretriz arquitetural da WebApp (2026-11-25)

A WebApp será estática e browser-only, hospedada em GitHub Pages/HTTPS. Não
haverá backend, servidor localhost, instalação ou processo auxiliar na máquina
do usuário. A PoC oferece Companion USB/serial via Web Serial e Companion BLE
via Web Bluetooth.

**O codec Python já existente é reutilizado sem qualquer modificação.** A
hipótese para executá-lo no navegador é Pyodide/WebAssembly, ainda pendente de
prova de conceito. Nenhum arquivo, API, algoritmo, vetor binário ou teste do
codec pode ser alterado para atender à WebApp. Se a execução browser-only não
for viável sem modificar o codec, a implementação deve parar para decisão
humana. Adaptadores e wrappers novos ficam fora da camada de codec.

A biblioteca `@liamcottle/meshcore.js` `1.15.1` foi avaliada quanto à licença e
à API de conexão/texto e está fixada na PoC. O suporte a envio/recepção binária
de grupo e o comportamento com o firmware/hardware identificado ainda precisam
ser validados. Chrome/Edge desktop são o alvo inicial; Linux deve ser testado
cedo. Não há integração MeshCore real comprovada nesta revisão.

## Verificação da PoC browser-only serial/texto (2026-11-25)

A primeira entrega incremental foi implementada em `web/`, sem alterar o codec,
o protocolo MM1 ou os transportes Python. A página estática:

- verifica contexto seguro e `navigator.serial`;
- conecta ao Companion pela `WebSerialConnection` da biblioteca
  `@liamcottle/meshcore.js` `1.15.1`, usando USB/serial a 115200 baud;
- lista canais sem persistir ou exibir segredos;
- envia mensagens de texto comuns e lê mensagens pendentes do canal;
- trata cancelamento, erro, desconexão e reconexão na interface;
- pode ser publicada pelo workflow `.github/workflows/deploy-webapp.yml`.

Verificações executadas:

```bash
cd web
npm test
node --check src/app.js
node --check src/meshcore-adapter.js
node --check src/support.js
```

Resultado: 4 testes JavaScript passaram e os três módulos passaram na checagem
de sintaxe. Um smoke test em Chrome headless carregou a página em `localhost`
e confirmou o carregamento do módulo ESM externo; o modo headless não possui
uma porta USB/serial real para validar a conexão.

Ainda não há evidência de conexão Web Serial, seleção de canal ou entrega por
rádio com duas placas MeshCore reais. A PoC de imagem não valida FEC,
retransmissão ou comportamento de rádio.

## Verificação do ajuste USB/serial (2026-12-04)

O adaptador da PoC mantém uma fila única para operações que usam o mesmo enlace
serial. Assim, a leitura automática de mensagens disparada por `MsgWaiting` não
concorre com a leitura de canais nem com o envio de texto. A fila é reiniciada
quando a porta é encerrada ou desconectada, permitindo reconexão sem herdar
operações pendentes da conexão anterior.

Verificações executadas:

```bash
cd web
npm test
node --check src/app.js
node --check src/meshcore-adapter.js
node --check src/channel-reference.js
node --check src/pyodide-codec.js
node --check src/device-name.js
node --check src/serial-operation-queue.js
node --check src/support.js
```

Resultado: 13 testes JavaScript passaram e os sete módulos passaram na
verificação de sintaxe. O teste continua sendo de código/mocks locais; ainda não
há validação com porta USB física, duas placas, rádio, MM1 ou transporte
binário. Um smoke test em Chrome headless carregou `web/index.html` servido em
`localhost` e confirmou os elementos de nome do firmware; o ambiente headless
não fornece uma porta USB/serial física.

## Verificação da preparação e transporte inicial de imagens (2026-12-04)

A WebApp foi validada em Chrome headless com Pyodide `0.27.2`, carregando os
módulos Python existentes de codec e protocolo. Uma fixture grayscale `2x2`
produziu `2` bytes codificados, um pacote MM1 de `23` bytes e metadata v1
esperada. O build Docker também serviu `index.html` e
`src/meshmedia_lab/media.py`.

O teste não substitui o ensaio com duas placas: ainda falta comprovar envio e
recepção de `GRP_DATA`/`sendChannelData()` em hardware real, perdas, limites de
rádio e reconstrução ponta a ponta.

## Verificação da referência de canal e leitura de datagramas (2026-12-04)

A interface resolve o índice numérico do valor atual do seletor no momento de
cada envio, tanto para texto quanto para imagem. O adaptador valida e
normaliza esse índice antes de chamar o Companion. No receptor, `channelData`
é separado do painel textual, encaminhado para a fila de reassemblagem e
registrado com índice de canal e tamanho em bytes. A WebApp também drena a fila
uma vez após o handshake, além de responder a `MsgWaiting`.

Os testes locais cobrem valores de seletor numéricos, canal zero, referências
inválidas e resolução de um canal pelo índice. Isso não comprova ainda a
entrega pelo rádio nem substitui a leitura com duas WebApps conectadas.

## Versionamento e execução da interface inicial (2026-12-04)

A interface de teste está identificada como `0.1.0` em `web/package.json`.
`web/Dockerfile` e `web/docker-compose.yml` empacotam os assets estáticos e as
fontes Python necessárias ao Pyodide em Nginx; o container não acessa portas
seriais nem adiciona backend.
As instruções para o servidor HTTP no terminal e para Docker Compose estão em
`web/README.md` e também resumidas no README da raiz.

## Verificação do diagnóstico e da recepção de imagens (2026-12-08)

A correção foi validada sem alterar o codec Python ou o wire format MM1 v1:

```bash
cd web
npm test
cd ..
for file in web/src/*.js; do node --check "$file"; done
PYTHONPATH=src:. python3 -m unittest discover -s tests -p 'test_*.py'
git diff --check
```

Também foram executados smoke tests em Chrome headless. A página local carregou
o painel de metadados sem erro de JavaScript, e uma fixture grayscale `128x128`
foi preparada, inspecionada em `128` fragmentos e reassemblada/decodificada
com sucesso após a deduplicação. Uma fixture RGB332 `64x64` com os fragmentos
`4` e `24` removidos gerou uma prévia parcial com `27/29` fragmentos. O teste
browser não substitui o ensaio com duas placas, perdas ou limites de rádio
reais.

## Verificação da Fase 1 da Issue #65

A WebApp passou a executar cada `sendChannelData()` como uma operação serial
individual. O intervalo baseline de 2.000 ms ocorre fora da fila, permitindo que
`MsgWaiting` agende `getWaitingMessages()` entre fragmentos. O adaptador também
preserva o `errCode` bruto observado no evento de erro do Companion, suporta
cancelamento cooperativo e invalida a conexão em timeout para evitar liberar a
fila enquanto um comando físico ainda pode estar pendente.

As operações serializadas são vinculadas à conexão e à geração em que foram
criadas. Ao desconectar ou invalidar uma conexão, a fila antiga é fechada e
operações pendentes não podem executar sobre uma reconexão. Os contadores
`queued`, `submitted` e `accepted` representam, respectivamente, comando
enfileirado, comando iniciado e resposta `OK` recebida.

Em timeout, a fila é fechada no ponto em que a operação detecta o timeout,
antes de propagar a falha ao coordenador. Isso impede que o encadeamento da
fila avance uma operação pendente enquanto a promise subjacente do Companion
ainda pode estar ativa. A conexão física é inutilizada e a próxima conexão
aguarda o término do `close()` anterior. Callbacks de observabilidade são
isolados: exceções em `onError`, `onStateChange`, `onMessage`,
`onChannelData`, progresso ou estado não mascaram erros de transporte nem
interrompem a limpeza.

### Transmission Pacer

O `TransmissionPacer` oferece `FIXED`, `JITTER` e `ADAPTIVE`, com defaults
 experimentais de 2.000 ms inicial, limites de 1.000–10.000 ms, jitter de 20%,
 backoff 1,5, recuperação 0,9, janela estável de 5 e máximo de 5 erros
 consecutivos. O modo adaptativo reage apenas a timeout e falha contextual de
 drenagem. Erros `companion-error`, inclusive o código 3 ambíguo, são não
 classificados: preservam o código bruto para diagnóstico, mas não alteram o
 intervalo. Não classifica erros permanentes ou de configuração como
 congestionamento. Seus dados são observabilidade local, não métricas de entrega
 RF. A aceitação `OK` permanece local e os estados continuam
`queued`, `submitted`, `accepted` e `not-confirmed`.

A validação física, o atraso de ACK e os fragmentos confirmados pelo destino
continuam futuros; o pacer não cria dependência desses sinais.

A interface distingue `Enviando`, `Aceito pelo Companion` e `Entrega não
confirmada`, mas não apresenta `ACK recebido` para imagens porque
o Companion não fornece esse sinal para `GRP_DATA`. O campo de hashes de caminho mostra
somente a quantidade codificada de hashes de caminho quando consistente entre
os fragmentos; não representa os repetidores individuais nem uma rota completa.

Esse mesmo tratamento é aplicado às operações comuns de canal, nome do
dispositivo e leitura de `SELF_INFO`. A invalidação exige identidade e geração
correspondentes; uma operação tardia de uma geração antiga não pode invalidar
uma conexão estabelecida posteriormente.

Os estados finais de envio local são aceitação pelo Companion,
`not-confirmed`, cancelamento, desconexão ou falha. A implementação não declara
entrega ao destinatário, não implementa ACK/NACK, retransmissão ou route
learning, e não altera MM1 v1.

Testes específicos cobrem envio longo com drenagem simultânea, ausência de
concorrência de comandos, código bruto de erro, cancelamento e desconexão.
Também cobrem múltiplas notificações `MsgWaiting`, notificação durante
drenagem, texto durante TX, reconexão rápida, exceções em callbacks e
cancelamento antes do primeiro pacote.

## Verificação da seleção Web Bluetooth/Web Serial (2026-12-15)

A WebApp passou a detectar os dois transportes em contexto seguro, permitir a
seleção na interface e abrir o Companion pelo caminho correspondente:

- `WebBleConnection` usa o serviço GATT BLE oficial do Companion e exige
  firmware Companion BLE;
- `WebSerialConnection` permanece disponível para firmware Companion USB;
- a fila existente continua compartilhada pelas operações de canais, texto,
  dados binários e drenagem de mensagens;
- o protocolo MM1 v1, o codec e os bytes de dados não foram alterados.

Verificações executadas:

```bash
cd web
npm test
cd ..
for file in web/src/*.js; do node --check "$file"; done
git diff --check
```

Resultado: 55 testes JavaScript passaram, todos os módulos JavaScript passaram
na checagem de sintaxe e `git diff --check` não encontrou problemas. Ainda não
há validação com Chrome Android, Companion BLE físico, MTU GATT ou transmissão
de imagem por Bluetooth.

## Diagnóstico de truncamento BLE

Pacotes MM1 de `144` bytes de payload ocupam `165` bytes completos. Ao serem
entregues como `CHANNEL_DATA_RECV`, somam 9 bytes de cabeçalho e excedem a
notificação GATT compatível com MTU 176. A WebApp passa a usar `143` bytes como
valor padrão, limitar o envio local BLE a pacotes MM1 de `164` bytes e informar
explicitamente quando um pacote recebido declara mais bytes do que efetivamente
chegaram. O wire format MM1 v1 não foi alterado.

## Verificação do fallback AVIF WASM (2026-12-16)

Quando o Canvas do Chrome devolve PNG para uma solicitação `image/avif`, a
WebApp agora carrega sob demanda `@jsquash/avif@2.1.1` pela CDN e valida o
resultado antes de preparar os pacotes. Um smoke test em Chrome headless
produziu `317` bytes começando por `00 00 00 20 66 74 79 70 61 76 69 66`
(`ftypavif`) e registrou a estratégia `WASM @jsquash/avif@2.1.1`.

Também foram executados:

```bash
cd web
npm test
node --check src/avif-browser.js
node --check src/app.js
cd ..
PYTHONPATH=src:. python3 -m unittest discover -s tests -p 'test_*.py'
git diff --check
```

Resultado: 58 testes JavaScript, 171 testes Python e checagens de sintaxe/diff
passaram. A validação ainda não cobre Chrome Android, Bluetooth físico,
Companion ou entrega por rádio.

## Verificação das Issues #83/#84 — BUILD local

A especificação formal e a implementação local do AVIF Tiled v3 foram
verificadas sem alterar os vetores ou o comportamento dos caminhos MM1 v1 e
tiled/RLE v2:

```bash
PYTHONPATH=src:. python3 -m unittest discover -s tests -p 'test_*.py'
python3 -m pytest -q
ruff check src/meshmedia_lab/protocol/avif_tiled.py \
  src/meshmedia_lab/application/avif_tiled.py \
  src/meshmedia_lab/protocol/descriptor.py \
  src/meshmedia_lab/application/render.py \
  tests/unit/test_avif_tiled.py
cd web && npm test
cd ..
for file in web/src/*.js; do node --check "$file"; done
git diff --check
```

Resultado: 190 testes Python passaram (377 subtests no pytest), 60 testes
JavaScript passaram, Ruff e checagens de sintaxe passaram e o diff não possui
whitespace inválido. O pytest emitiu somente o warning de depreciação do
plugin `anyio`. Os testes v3 cobrem os payloads 64, 143 e 144, offsets, flags,
CRC, ordem reversa, duplicatas, conflitos, partes ausentes, registros antes do
descritor, expiração/quarentena, colisões, orçamento de memória, bordas,
dimensões variadas, os quatro subsamplings e decodificação independente.

Um smoke test Chrome headless carregou a página servida localmente e confirmou
a opção AVIF Tiled v3. Não há ainda teste automatizado de uma transação v3
com Pyodide dentro do navegador, nem validação com BLE/USB, Companion, duas
estações ou rádio MeshCore. Esses limites não são apresentados como suporte
físico implementado.

## Verificação do carregamento AVIF Tiled no Pyodide (2026-12-16)

O runtime browser-only passou a incluir `application/avif_tiled.py` e
`application/render.py`, dependências importadas por
`meshmedia_lab.application`. Um teste JavaScript fixa a presença desses dois
assets na lista carregada pelo Pyodide, evitando a falha de importação observada
na preparação de imagens AVIF Tiled.

## Verificação da expansão AVIF Tiled para 256x256 (2026-12-16)

O limite lógico dos codecs foi ampliado para `256x256`. A expansão não altera o
cabeçalho MM1 v1 nem o layout dos descritores. A WebApp usa `128x128` como
valor inicial, mantém AVIF selecionado por padrão, usa Legacy como transmissão
inicial para reduzir mensagens e não exibe mais o rótulo “experimental” no
codec AVIF.
