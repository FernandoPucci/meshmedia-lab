# Enquadramento tiled MM1 — extensão RLE

Esta extensão opt-in preserva o envelope MM1 v1: cabeçalho de 19 bytes,
`CRC-16/CCITT-FALSE` de 2 bytes e limite conservador de 165 bytes para
`GRP_DATA`. Com isso, o payload MM1 máximo é `165 - 21 = 144` bytes.

## Decisão de framing

Foram avaliadas duas alternativas:

| Alternativa | Vantagens | Custos |
|---|---|---|
| A — um pacote MM1 por parte de tile | Reassembly simples, perda isolada por tile, ordem arbitrária natural e cálculo exato de mensagens | Repete o cabeçalho MM1 por parte |
| B — vários registros no payload | Melhor aproveitamento em tiles muito pequenos | Receptor precisa multiplexar registros, uma perda afeta vários tiles e o CRC não identifica o registro corrompido |

O framing inicialmente implementado foi A. Após a medição, esta revisão adota
**B**: vários registros de tiles por payload MM1. O custo de 21 bytes por
mensagem permanece, mas o registro TL é repetido somente quando necessário.
Cada tile continua independente; somente a perda de uma mensagem pode afetar
vários tiles que compartilhavam aquele payload.

## Descriptor tiled v2

O descritor é independente da versão MM1 e começa por `TD`, seguido de
`body_length=20`. O corpo big-endian é:

```text
version(1) | flags(1) | media_type(1) | codec(1)
width(2) | height(2) | levels(2) | compressed_length(4)
compression_id(1) | tile_width(1) | tile_height(1)
tile_columns(1) | tile_rows(1) | parameters_length(1)
```

`version=2`, `compression_id=1` (RLE), tile nominal de 16×16 e
`parameters_length=0`. `compressed_length` é a soma dos bytes transmitidos
dos tiles RLE; não é o tamanho original. O tamanho original de cada tile é
validado pelo codec, pela geometria e pelo descritor. RLE pode expandir:
o transmissor transmite RLE nesta extensão e registra a expansão nas métricas.

## Registro de parte v2

```text
TL | version(2) | tile_index(2) | part_number(2) | part_count(2)
   | transmitted_length(2) | offset(2) | data_length(1) | part_data
```

O registro ocupa 14 bytes de overhead. `tile_index` é row-major. Cada tile é
RLE-encoded independentemente; `part_count`, `offset`, `data_length` e o
comprimento total permitem detectar ausência, sobreposição e cobertura
incompleta. Um payload MM1 pode conter registros de tiles diferentes. O CRC MM1
valida cada pacote; a reconstrução valida adicionalmente RLE e tamanho original
do tile.

O descritor é enviado no primeiro pacote, mas registros posteriores podem ser
armazenados fora de ordem antes dele. O cabeçalho MM1 continua identificando
imagem, codec e dimensões; o descritor completa a geometria tiled e a política
de compressão.

O packetizer padrão usa payload MM1 de 144 bytes e rejeita valores acima desse
limite no perfil MeshCore conservador. O primeiro pacote reserva 23 bytes para
o descritor; partes normais podem carregar até 130 bytes de dados RLE e a
primeira parte até 107 bytes.

## Estados e timeout

Cada tile possui estado `receiving`, `complete`, `expired` ou `invalid`.
Duplicatas idênticas são idempotentes; duplicatas conflitantes invalidam
somente o tile. O timeout é por tile e libera seus fragmentos não concluídos.
Tiles completos/renderizados não são removidos nem afetados pela expiração de
outros tiles. Um fragmento recebido depois de `expired` inicia uma nova coleta
do tile, sem ressuscitar bytes antigos.

## Integração

`TiledFragmenter` produz objetos `Packet` MM1 reais e
`TileReassembler` recebe `Packet.from_bytes()` após validação do CRC. O
transporte em memória/UDP é integração local do fluxo MM1; não é evidência de
hardware MeshCore. Nenhum adaptador físico é implementado nesta etapa.
