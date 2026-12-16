# AVIF Tiled v3 — Planejamento consolidado da Issue #83

**Issue:** #83 — Especificar arquitetura de tiles espaciais independentes de codec para AVIF  
**Issue dependente:** #84 — Implementar transmissão e renderização progressiva por tiles AVIF  
**Estado:** especificação formal aprovada para BUILD; a implementação ocorre
sequencialmente na Issue #84
**Branch:** `feature/issue-83-avif-tiled-architecture`

## 1. Escopo e estado da revisão

Este documento consolida o planejamento aprovado conceitualmente para a
especificação AVIF Tiled v3. A implementação da #84 segue agora em BUILD após
a aprovação formal do wire format, dos limites e das políticas de sessão.

Não fazem parte desta etapa:

- alteração do cabeçalho MM1 v1;
- alteração do CRC-16/CCITT-FALSE;
- alteração do tiled/RLE v2;
- alteração dos codecs Grayscale, RGB332 ou AVIF monolítico;
- firmware MeshCore;
- ACK/NACK, retransmissão ou retomada;
- seleção de codec por tile;
- RLE sobre bytes AVIF.

## 2. Componentes existentes e fronteiras

### Reutilizar

- `src/meshmedia_lab/codec/avif.py`: `AvifEncoder` e `AvifDecoder`;
- `src/meshmedia_lab/protocol/packet.py`: envelope MM1 v1 e CRC;
- `src/meshmedia_lab/application/render.py`: conceito de canvas com lacunas;
- `src/meshmedia_lab/application/pipeline.py`: coordenação local;
- transporte em memória e UDP;
- testes e benchmark AVIF existentes.

### Preservar sem alterar semanticamente

- `src/meshmedia_lab/protocol/descriptor.py`: descritor v1 e tiled v2;
- `src/meshmedia_lab/protocol/tiled.py`: framing e reassembly RLE;
- `src/meshmedia_lab/codec/tiles.py`: tiles Grayscale/RGB332;
- `src/meshmedia_lab/codec/rle.py`;
- MM1 legado e AVIF monolítico.

### Criar para v3

- tiler espacial independente de codec;
- packetizer de bytes por tile;
- reassembler de bytes por tile;
- contrato de tile AVIF na aplicação;
- integração progressiva da decodificação e renderização.

O reassembler v3 não poderá importar Pillow, `AvifDecoder`,
`ImageDecoder`, `Rgb332Decoder` ou componentes de pixels.

## 3. Descritor AVIF Tiled v3

O descritor começa com:

```text
TD(2) | body_length(1) | body(24) | codec_parameters
```

O corpo big-endian de 24 bytes é:

```text
version              uint8   = 3
flags                uint8   = 0
media_type           uint8   = 0x01 IMAGE
codec                uint8   = 0x03 AVIF
image_width          uint16
image_height         uint16
levels               uint16   = 0
encoded_length       uint32   soma dos bytes AVIF dos tiles
compression_id       uint8    = 0 NONE
tile_width           uint16
tile_height          uint16
tile_columns         uint16
tile_rows            uint16
parameters_length    uint8
```

O tamanho total é:

```text
descriptor_total = 3 + body_length + parameters_length
```

Para os parâmetros AVIF v1, `parameters_length=4` e o descritor ocupa 31
bytes.

O parser deve aceitar parâmetros não vazios somente para v3. Descritor v1
(corpo de 16 bytes) e descritor v2 (corpo de 20 bytes) continuam exigindo
`parameters_length=0`.

## 4. Registro TL v3

O registro de parte é:

```text
TL(2)
version              uint8   = 3
tile_index           uint32
part_number           uint16
part_count            uint16
tile_encoded_length   uint32
offset                uint32
data_length           uint8
part_data             bytes
```

O cabeçalho fixo ocupa 20 bytes.

Validações:

- `tile_index < tile_columns * tile_rows`;
- `part_number < part_count`;
- `tile_encoded_length > 0`;
- `offset <= tile_encoded_length`;
- `data_length <= tile_encoded_length - offset`;
- `data_length > 0`;
- partes não podem sobrepor intervalos;
- cobertura final deve ser exatamente `tile_encoded_length`;
- duplicata idêntica é idempotente;
- duplicata conflitante invalida somente o tile.

## 5. Parâmetros AVIF

O perfil v3 usa quatro bytes:

```text
parameter_version  uint8
quality            uint8
speed              uint8
subsampling_id     uint8
```

Regras:

- `parameter_version=1`;
- `quality=0..100`;
- `speed=0..10`;
- `save_options` arbitrários são proibidos;
- todos os tiles usam os mesmos valores;
- a entrada deve ser normalizada para um modo comum, preferencialmente RGB.

Mapeamento normativo:

| ID | Valor |
|---:|---|
| `0` | `4:0:0` |
| `1` | `4:2:0` |
| `2` | `4:2:2` |
| `3` | `4:4:4` |

Validação realizada com Pillow `9.0.1` e `pillow-avif-plugin 1.6.0`:

- os quatro valores foram aceitos pelo encoder;
- os quatro valores foram decodificados;
- dimensões foram preservadas em tiles `1x1`, `2x1`, `3x2`, `7x5` e `8x8`.

Essa compatibilidade deve continuar sendo coberta por testes e registrada por
versão da biblioteca.

## 6. Flags

A semântica v3 é exclusiva do novo caminho:

| Situação | Flags |
|---|---:|
| pacote único | `0x07` |
| primeiro pacote | `0x05` |
| pacote intermediário | `0x00` |
| último pacote | `0x02` |

O código histórico exige `FLAG_INLINE_DESCRIPTOR` em todos os pacotes de
determinados caminhos descriptor/tiled. Essa semântica não pode ser alterada
para v1 ou v2.

## 7. Identificação de sessões

### Recomendação

Usar:

```text
transport_context + sender_context + image_id
```

sem acrescentar campo ao TL v3 nesta versão.

O `image_id` deve ser único entre transmissões ativas no mesmo contexto.
Reutilização exige timeout e quarentena.

### Contextos

| Transporte | Contexto |
|---|---|
| UDP | origem e destino do socket |
| Memória | instância do transporte |
| WebApp | canal e remetente, se disponível |
| MeshCore com identidade | canal e identidade |
| MeshCore sem identidade | canal e `image_id` |

Sem identidade confiável do remetente, duas transmissões simultâneas com o
mesmo `image_id` não podem ser distinguidas com segurança. O receptor deve
rejeitar conflitos, não mesclar dados.

### Alternativas futuras

Um `session_id uint32` por registro aumentaria o TL de 20 para 24 bytes:

| Payload | primeiro | normal |
|---:|---:|---:|
| 64 | 9 | 40 |
| 143 | 88 | 119 |
| 144 | 89 | 120 |

Um nonce `uint64` aumentaria o TL para 28 bytes:

| Payload | primeiro | normal |
|---:|---:|---:|
| 64 | 5 | 36 |
| 143 | 84 | 115 |
| 144 | 85 | 116 |

Essas alternativas somente devem ser adotadas se a concorrência sem
identidade confiável se tornar requisito.

## 8. Limites e memória

Para a implementação atual, o limite lógico do AVIF Tiled v3 é `256x256`.
Grayscale e RGB332 preservam seus limites próprios; a expansão específica do
AVIF não altera o cabeçalho MM1, o descritor ou os limites desses codecs.

Limites operacionais v3:

| Recurso | Limite |
|---|---:|
| largura lógica | 256 |
| altura lógica | 256 |
| área lógica máxima | 65.536 pixels |
| tile nominal | `1..128` |
| tiles por sessão | 16.384 |
| bytes por tile | 262.144 |
| bytes codificados totais | 2.097.152 |
| parâmetros | 32 bytes |
| partes por tile | 8192 |
| memória de bytes por sessão | 4 MiB |
| sessões simultâneas | 4 |
| memória global de reassembly | 16 MiB |
| fragmentos MM1 | 65.535 |

As dimensões `1024x1024` permanecem uma possibilidade futura, não um requisito
da primeira implementação.

O reassembler deve:

- validar todos os comprimentos antes de alocar;
- limitar bytes pendentes antes do descritor a 64 KiB por sessão;
- limitar registros pendentes antes do descritor a 1024;
- rejeitar buffers acima dos limites;
- não alocar a partir de `uint32` sem validação;
- contabilizar bytes, metadata, intervalos e buffers temporários;
- liberar buffers depois do consumo do tile;
- expirar sessões abandonadas;
- preservar tiles completos ao expirar tiles incompletos.

Timeouts são parâmetros operacionais. O timeout de tile e o timeout de sessão
devem ser configuráveis; os testes usarão relógio injetável.

## 9. Cálculo de payload e overhead

Sem session ID adicional:

```text
TL header = 20
descriptor_total = 31

primeiro pacote = P - 31 - 20
pacote normal   = P - 20
```

| Payload | primeiro tile | tile normal |
|---:|---:|---:|
| 64 | 13 | 44 |
| 143 | 92 | 123 |
| 144 | 93 | 124 |

Para um AVIF de 333 bytes, um registro por pacote:

| Payload | Pacotes | Tamanhos | Offsets |
|---:|---:|---|---|
| 64 | 9 | `85×8 + 53` | `0,13,57,101,145,189,233,277,321` |
| 143 | 3 | `164,164,159` | `0,92,215` |
| 144 | 3 | `165,165,157` | `0,93,217` |

Flags:

```text
P=64: 05,00,00,00,00,00,00,00,02
P=143: 05,00,02
P=144: 05,00,02
```

## 10. Vetor de referência

AVIF utilizado:

```text
dimensões: 4x3
quality: 60
speed: 6
subsampling: 4:2:0
tamanho: 333 bytes
SHA-256:
dcab44a1e89d44e89185b5910b8046310d70bcede201b585671b3714d06ba042
```

Descritor:

```text
54 44 18 03 00 01 03 00 04 00 03 00 00 00 00 01
4d 00 00 04 00 03 00 01 00 01 04 01 3c 06 01
```

CRC por pacote validado:

```text
P=64:
4e87 3fc1 d1af 6eb2 248b 8ca4 cfcd 7bda d2c1

P=143:
5b00 90f0 f1e7

P=144:
2ea7 a4b4 2629
```

Os scripts de validação confirmaram:

- cabeçalho MM1;
- `payload_length`;
- flags;
- part numbers;
- offsets;
- CRC;
- `Packet.from_bytes()`;
- reassembly fora de ordem;
- decodificação AVIF.

## 11. Compatibilidade

### MM1 v1

Inalterado:

- cabeçalho de 19 bytes;
- CRC;
- flags históricas;
- fragmentação;
- AVIF monolítico;
- Grayscale e RGB332.

### Descriptor v1

- corpo de 16 bytes;
- parâmetros proibidos;
- AVIF continua fora do descritor v1.

### Tiled/RLE v2

- corpo de 20 bytes;
- `compression_id=RLE`;
- tiles de até 16x16;
- registros TL v2 de 14 bytes;
- sem alteração de flags ou vetores.

### AVIF Tiled v3

- corpo de 24 bytes;
- parâmetros permitidos;
- `compression_id=NONE`;
- TL v3 de 20 bytes;
- reassembler somente de bytes;
- decodificação na aplicação.

## 12. Plano de implementação da #84

### Etapa 1 — Congelamento documental

**Objetivo:** aprovar wire format, limites, sessão e subsampling.  
**Arquivos:** documentos de arquitetura, descritor, perfil, SDD, matriz e
changelog.  
**Testes:** revisão de vetores e compatibilidade.  
**Aceite:** nenhuma decisão de wire format pendente.

### Etapa 2 — Parser v3

**Arquivos:** `protocol/descriptor.py` e testes de descritor.  
**Componentes:** `TiledV3Descriptor` ou validação v3 isolada.  
**Testes:** v1/v2 inalterados; v3 com parâmetros; truncamentos; limites.

### Etapa 3 — Tiler espacial

**Arquivos:** novo módulo na camada de aplicação e testes geométricos.  
**Componentes:** `TileGeometry`, `SpatialTile`, grade row-major.  
**Aceite:** bordas, retângulos, dimensões não múltiplas e sem sobreposição.

### Etapa 4 — Codec AVIF por tile

**Arquivos:** integração de aplicação e testes AVIF.  
**Componentes:** encoder/decoder de tile usando `AvifEncoder`/`AvifDecoder`.  
**Aceite:** cada tile é AVIF completo e decodificável isoladamente.

### Etapa 5 — Packetização v3

**Arquivos:** novo packetizer de bytes e testes de framing.  
**Componentes:** `TileBytePacketizer`, registro TL v3.  
**Aceite:** payloads 64, 143, 144; ordem arbitrária; flags corretas.

### Etapa 6 — Reassembly

**Arquivos:** novo `TileByteReassembler` e testes.  
**Aceite:** sem imports de imagem; limites; duplicatas; sobreposição; timeout;
perdas; tile incompleto sem decode.

### Etapa 7 — Pipeline e renderer

**Arquivos:** `application/pipeline.py`, `application/render.py` e testes de
integração.  
**Aceite:** tile completo renderiza imediatamente; lacunas permanecem visíveis.

### Etapa 8 — Regressão

Executar toda a suíte contra:

- MM1 legado;
- descriptor v1;
- tiled/RLE v2;
- Grayscale;
- RGB332;
- AVIF monolítico;
- FEC existente.

### Etapa 9 — Benchmarks

Comparar monolítico e tiled para tiles 16, 32, 64 e 128, qualities 30, 45, 60
e 75, todos os subsamplings aprovados e payloads 64, 143 e 144.

### Etapa 10 — WebApp

Somente depois do Python local. Reutilizar Canvas/WASM existente e Pyodide
apenas para framing/reassembly. Se o runtime browser não for comprovado,
deixar a integração como pendência separada.

## 13. Resoluções adotadas na passagem PLAN -> BUILD

### 13.1 Limite de tiles

O limite de 4096 foi rejeitado por não permitir a combinação válida de imagem
128x128 com tiles 1x1. O limite aprovado continua sendo **16.384 tiles por
sessão**; imagens 256x256 permanecem sujeitas a esse limite de grade. Ele é
aplicado ao descritor, ao tiler, ao packetizer e ao reassembler.

### 13.2 Partes, payload e fragmentos

O perfil v3 aceita payloads MM1 de 64 a 144 bytes. Com cabeçalho TL de 20
bytes, descritor completo de 31 bytes e `tile_encoded_length` máximo de
262.144 bytes, o pior caso de `P=64` precisa de no máximo 5.960 partes para um
tile (13 bytes na primeira parte e 44 nas seguintes), abaixo de
`part_count <= 8192`. A sessão continua limitada a 65.535 pacotes MM1. Valores
fora do perfil são rejeitados antes da packetização.

### 13.3 Memória

O limite de 4 MiB por sessão permanece, mas sua composição foi formalizada:
até 2 MiB de bytes codificados, mais até 2 MiB para metadados, intervalos,
filas e a cópia temporária máxima de um tile. Quatro sessões totalizam no
máximo 16 MiB globais. Registros antes do descritor ficam limitados a 64 KiB e
1.024 registros; toda alocação é contabilizada antes de ocorrer.

### 13.4 Comprimento codificado

`encoded_length` significa exclusivamente a soma exata dos bytes codificados
dos tiles AVIF completos. Descritor, registros TL, envelopes MM1 e CRC nunca
entram nessa soma.

### 13.5 Sessões sem session_id no wire

A chave lógica é `transport_context + sender_context + image_id`. Colisões no
mesmo contexto são rejeitadas, identificadores expirados permanecem em
quarentena pelo timeout de sessão e fragmentos atrasados não reabrem uma sessão
antiga. Quando não há identidade do remetente, transmissões simultâneas com o
mesmo `image_id` são indistinguíveis e não podem ser mescladas.

Essas decisões e o contrato completo estão em
[`docs/avif-tiled-v3.md`](avif-tiled-v3.md).

## 14. Decisões pendentes de aprovação humana (resolvidas para esta BUILD)

1. Alternativa A para a chave lógica de sessões.
2. Proibição de sessões ambíguas no mesmo contexto.
3. Mapeamento de subsampling `0..3`.
4. Limites operacionais corrigidos.
5. `256x256` como limite lógico atual do AVIF Tiled v3.
6. Política limitada de registros antes do descritor.
7. Timeouts operacionais configuráveis e testáveis com relógio injetável.
8. Separação definitiva dos reassemblers v1/v2/v3.

## 15. Recomendação GO/NO-GO

**GO para BUILD:** a #83 está formalizada em `docs/avif-tiled-v3.md`; a #84
deve implementar e testar o contrato sem alterar MM1 v1 ou tiled/RLE v2.

A implementação da #84 segue nas etapas descritas neste BUILD. O wire format
v1, o parser histórico, o tiled/RLE v2, os codecs existentes e o firmware
MeshCore permanecem preservados.
