# Issue #65 — auditoria técnica da Fase 0

**Data:** 2026-12-10  
**Escopo:** WebApp, `@liamcottle/meshcore.js@1.15.1` e protocolo Companion/MeshCore  
**Branch:** `audit/issue-65-phase-0`

Este documento registra a auditoria obrigatória antes da implementação de
MM1-RT. Ele separa fatos observados em código/documentação de hipóteses e
validações que ainda exigem hardware. Nenhuma alteração foi feita no wire
format MM1 v1.

## Fontes consultadas

| Fonte | Referência |
|---|---|
| WebApp | `web/src/meshcore-adapter.js`, `web/src/serial-operation-queue.js` |
| Dependência instalada | `@liamcottle/meshcore.js@1.15.1`, tarball npm com integrity `sha512-P7h5N56AI/Fzd/GBDdnLCngtT3qe87zqyXCcEinbQzqpjpzOh+GJt+x/Wsj+kE3NBkUKymc7hkiEj23XDHJayw==` |
| Código da dependência | `src/connection/connection.js`, `src/packet.js`, `src/meshcore_path.js` |
| Firmware/documentação upstream | MeshCore `main`, commit `0ec908371c9e3e6c9244edff323990cfcf794a88` |
| Documentação local | `docs/meshcore-reference.md`, `web/README.md` |

O firmware upstream e a biblioteca JavaScript devem continuar sendo tratados
como versões independentes. A versão efetivamente instalada no navegador é a
dependência npm 1.15.1; o commit upstream acima é apenas a referência consultada
para a semântica do Companion e do pacote MeshCore.

## Fatos confirmados

| Item auditado | Evidência | Conclusão operacional |
|---|---|---|
| Versão da biblioteca | URL fixa `@liamcottle/meshcore.js@1.15.1` e constante `MESHCORE_JS_VERSION` | A WebApp não usa uma versão flutuante |
| Comando de envio | `sendChannelData()` monta `SEND_CHANNEL_DATA`, escreve canal, `pathLen`, path, `dataType` little-endian e payload | A API aceita rota explícita; a validade depende do firmware |
| Retorno de envio | `sendChannelData()` resolve somente ao receber `OK` e rejeita ao receber `ERR` | `OK` confirma aceitação do comando, não entrega ao destino nem reconstrução |
| Código detalhado de erro | `onErrResponse()` lê `errCode`, mas `sendChannelData()` usa callback sem argumento; o adaptador observa o evento bruto | A API de envio não entrega o código diretamente, mas o adaptador o preserva quando o evento está disponível |
| Erro de fila cheia | Companion documenta `ERR_CODE_TABLE_FULL = 3`, mas a biblioteca/adaptador não distinguem todos os contextos | Código 3 permanece não classificado para o pacer; o código bruto é preservado e não gera backoff automático |
| Limite de dados | `MAX_GROUP_DATA_LENGTH = 165`; 166–167 podem retornar `TABLE_FULL` apesar de serem rejeições permanentes | A WebApp deve continuar rejeitando acima de 165 bytes e nunca repetir cegamente `TABLE_FULL` |
| Flood no envio | `pathLen = 0xff`, sem bytes de path | É flooding conforme o protocolo Companion |
| Rota explícita no envio | `pathLen != 0xff` seguido dos bytes codificados do path | A API possui o parâmetro necessário para envio direto |
| Dados recebidos | `CHANNEL_DATA_RECV` contém SNR, canal, `pathLen`, `dataType`, comprimento e dados | O callback atual preserva SNR e `pathLen` |
| Semântica de `pathLen` recebido | No recebimento, `0xff` significa chegada por rota direta; outro valor é o `path_len` codificado do pacote floodado | Não é uma contagem simples de bytes |
| Bytes do caminho recebido | A documentação do Companion afirma explicitamente que os bytes do path não são encaminhados ao host | `pathLen` sozinho não permite reconstruir uma rota |
| Controle de mensagens pendentes | `MsgWaiting` apenas notifica; `getWaitingMessages()` chama `syncNextMessage()` repetidamente até `NoMoreMessages` | O leitor precisa drenar a fila, sem confundir notificação com ACK de aplicação |
| Serialização atual | `SerialOperationQueue` encadeia todas as operações; `sendBinaryPackets()` mantém a operação aberta durante todos os fragmentos e delays | A fila evita concorrência, mas o envio longo pode atrasar a drenagem |
| Airtime | O protocolo Companion upstream documenta `GetAirtime`; o adaptador atual não o expõe | A implementação futura deve distinguir estimativa disponível de medição real |
| Compatibilidade MM1 | O envio transporta os bytes MM1 como dados de grupo e não altera header, CRC ou flags | MM1-RT deve permanecer uma camada separada |

## Semântica exata do retorno local

O fluxo atual é:

```text
WebApp
  -> sendChannelData()
  -> comando SEND_CHANNEL_DATA no Companion
  <- OK ou ERR
```

O `OK` é emitido pelo Companion em resposta ao comando. Ele não contém
identificador de transmissão, confirmação de transmissão RF, ACK do destino ou
resultado de reassemblagem. O progresso atual da WebApp deve, portanto, ser
descrito como **aceito pelo Companion** ou **submetido localmente**, nunca como
entregue.

O firmware mantém uma fila de transmissão interna e pode retornar
`ERR_CODE_TABLE_FULL` quando ela está cheia. Esse retorno também pode ocorrer
para cargas de 166–167 bytes por uma inconsistência entre os limites da
validação do frame e do rádio; esse caso é permanente. Como a biblioteca 1.15.1
e o adaptador não expõem contexto suficiente para distinguir os casos com
segurança, o pacer trata todo erro `companion-error` como não classificado:
preserva `companionCode`, não aplica backoff e não realiza retry.

## Rotas e reverse path

O protocolo MeshCore possui rotas `FLOOD` e `DIRECT`. O comando Companion de
envio de dados de canal permite fornecer `pathLen` e os bytes do caminho,
portanto existe suporte de baixo nível para uma rota explícita.

Isso não é suficiente para implementar route learning na WebApp:

1. O receptor de `channelData` recebe somente o `pathLen` codificado.
2. Os hashes dos repetidores e sua ordem não chegam ao navegador.
3. `pathLen` não pode ser invertido para obter uma lista de nós.
4. O valor recebido `0xff` tem semântica diferente do valor enviado:
   recebido significa rota direta; enviado significa flood.
5. O método `setContactPath()` da biblioteca trabalha com contatos e chaves
   públicas, mas o datagrama de grupo usado pela WebApp não fornece uma
   identidade de destino equivalente nem o path observado.

**Decisão da auditoria:** reverse-path ACK/NACK e aprendizado de rota devem
permanecer bloqueados na WebApp atual. Não é seguro simular uma rota reversa
invertendo `pathLen`, inventando hashes ou invertendo uma lista inexistente.

Uma futura extensão mínima precisaria expor, de forma validada pelo firmware,
os bytes do caminho recebido (ou fornecer uma operação Companion de retorno de
path associada ao datagrama). Essa extensão deve ser especificada e testada
separadamente antes de ser usada pelo MM1-RT.

## Fila serial e recebimento durante envio

Há duas filas conceituais:

- a fila de promises da WebApp, que serializa comandos no enlace USB/serial;
- a fila de mensagens pendentes do Companion, drenada por
  `getWaitingMessages()`.

O envio de uma imagem atualmente executa todos os fragmentos e os intervalos
de 2 segundos dentro de uma única operação da primeira fila. A notificação
`MsgWaiting` pode solicitar uma drenagem, mas a drenagem espera a mesma fila
serial terminar. Assim, o mecanismo evita corrupção de comandos concorrentes,
porém não garante justiça entre uma transmissão longa e o leitor.

Esse resultado confirma o requisito da Fase 1: o transporte deve intercalar
fragmentos, drenagem e processamento de eventos, preservando a regra de que
operações incompatíveis não concorrem no mesmo enlace.

## Hipóteses ainda não confirmadas

| Hipótese | Por que não está confirmada | Validação necessária |
|---|---|---|
| O firmware/placa em uso corresponde ao comportamento upstream consultado | A WebApp não possui identificação persistida do firmware nem ensaio físico | Ler versão/capacidades e registrar modelo, firmware e build da placa |
| `OK` ocorre antes de a transmissão RF terminar | O protocolo de comando confirma apenas o aceite local; o timing não foi medido com instrumentação | Observar `OK`, ocupação do canal e eventual evento de transmissão em hardware |
| O tamanho/pressão da fila é observável por APIs públicas | Há erros e estatísticas, mas a WebApp atual não consulta fila nem `GetStats` | Ensaiar fila cheia com pacing controlado e registrar respostas |
| Flooding entrega todos os fragmentos sob a topologia alvo | Não há teste com duas placas e repetidores | Executar matriz RF com topologia, parâmetros e perdas documentados |
| Uma rota explícita permanece válida durante uma transferência | Não há route learning seguro via `channelData` | Só validar após extensão/API que forneça o path completo |
| O modelo de airtime usado localmente representa o rádio | A WebApp não chama `GetAirtime` e não mede airtime RF | Comparar `GetAirtime`, logs do firmware e medições físicas |

## Itens que exigem validação em hardware

1. Duas placas MeshCore Companion, uma TX e uma RX, com firmware identificado.
2. Envio e recepção de `GRP_DATA` usando `data_type=0xffff`.
3. Perda de fragmentos em comunicação direta e multi-hop.
4. Comportamento de `OK`, `ERR_CODE_TABLE_FULL`, desconexão e fila cheia.
5. Drenagem de mensagens enquanto o TX envia fragmentos.
6. Semântica de `pathLen` observada em flood e rota direta.
7. Qualquer proposta de retorno de path ou route learning.
8. Airtime, duty cycle, parâmetros RF e alteração de topologia.

## Decisões para as próximas fases

- Implementar primeiro a distinção de estados **submetido ao Companion** e
  **entrega confirmada**, sem chamar o primeiro de entrega.
- Refatorar a operação serial antes de introduzir ACK/NACK.
- Criar tratamento estruturado de erros; idealmente a integração deve preservar
  o `errCode` bruto da biblioteca/Companion.
- Não usar automaticamente `ERR_CODE_TABLE_FULL` como sinal adaptativo até que
  uma API/contexto confiável permita distinguir fila cheia de rejeição permanente.
- Usar flooding como fallback e baseline enquanto não houver path completo
  comprovadamente utilizável.
- Especificar MM1-RT sem reutilizar flags ou campos MM1 v1.
- Manter reverse-path experimental e desabilitado por limitação técnica.
- Não alterar parâmetros RF dos repetidores durante a investigação inicial.

## Status da Fase 0

| Entregável | Estado |
|---|---|
| Versão e implementação de `sendChannelData()` | Confirmado em 1.15.1 |
| Semântica do retorno local | Confirmada como resposta de comando, não entrega fim a fim |
| Códigos de erro e fila cheia | Código detalhado é preservado pelo adaptador, mas o contexto do código 3 é ambíguo e não é usado para adaptação |
| Recepção, `pathLen` e SNR | Confirmados; path completo não é exposto |
| Envio por rota explícita | Confirmado no comando/API, ainda sem validação RF |
| Reverse path reutilizável | Bloqueado na API atual |
| Concorrência serial | Limitação confirmada no desenho atual |
| Falha de drenagem | Identificável no `catch` contextual de `requestMessageDrain()`; erro original permanece intacto e o sinal é apenas local |
| Validação física | Pendente |

## ACK de imagem e hashes de caminho

A versão `@liamcottle/meshcore.js@1.15.1` expõe `SendConfirmed` (`0x82`) com
`ackCode` e `roundTrip`, mas esse push corresponde a mensagens diretas que
possuem uma expectativa de ACK registrada pelo Companion. A WebApp envia os
fragmentos por `sendChannelData()` como `GRP_DATA`; essa operação resolve com
`OK` local e não produz um `expectedAck` associável à imagem.

`GRP_DATA` também não possui identidade do remetente nem timestamp de aplicação.
Portanto, a WebApp não consegue criar um ACK de reassemblagem associável sem
introduzir um protocolo de controle adicional, identidade de transmissão e uma
extensão validada no firmware/Companion. A interface não simula `ACK recebido`,
não calcula tempo até ACK e mantém o estado como **entrega não confirmada**.

No recebimento, o Companion entrega somente `pathLen`: `0xff` indica rota
direta; os demais valores codificam tamanho e quantidade de hashes do caminho
(bits superiores e inferiores). A WebApp exibe a quantidade codificada de
hashes apenas quando todos os fragmentos da imagem concordam; não exibe os
hashes nem chama esse dado de rota completa. Para rota direta, formato inválido
ou fragmentos com valores diferentes, mostra **Hashes de caminho: não informado**.

