# MeshMedia Lab
## MM1 — MeshMedia v1: protocolo experimental de transmissão de imagens e áudio sobre redes MeshCore

- **Status:** Proposta inicial / fase de exploração
- **Abordagem:** Specification-Driven Development (SDD)
- **Objetivo:** Desenvolver um protocolo eficiente para transmissão de imagens e, futuramente, áudio através de redes MeshCore/LoRa.
- **Nome do protocolo:** MM1 (MeshMedia v1)
- **Revisão do SDD:** 0.9.4-draft
- **Versão da implementação de referência:** 0.1.0
- **Versão do protocolo binário:** 1
- **Conformidade:** Parcial
- **Matriz de implementação:** [`docs/implementation-status.md`](../docs/implementation-status.md)
- **Documentação de controle de erros:** [`docs/error-control.md`](../docs/error-control.md)
- **Perfil de transmissão:** [`docs/transmission-profile.md`](../docs/transmission-profile.md)
- **Transmission Descriptor:** [`docs/transmission-descriptor.md`](../docs/transmission-descriptor.md)
- **Matriz de experimentos:** [`docs/experiment-matrix.md`](../docs/experiment-matrix.md)

# 0. Versionamento e conformidade

O SDD e uma especificacao de evolucao. Ele pode registrar uma capacidade
proposta antes que exista codigo, mas cada capacidade deve declarar seu estado
de implementacao na [matriz de rastreabilidade](../docs/implementation-status.md).

O projeto usa tres identificadores independentes:

| Identificador | Funcao |
|---|---|
| Versao do software | Evolucao do pacote Python e de sua API. Atualmente `0.1.0`. |
| Versao do protocolo | Compatibilidade do formato binario transportado. Atualmente `1`. |
| Revisao do SDD | Evolucao dos requisitos, decisoes e propostas. Atualmente `0.9.3-draft`. |

Uma alteracao editorial nao altera a versao do software nem a versao do
protocolo. Uma alteracao incompativel no formato ou no significado dos pacotes
exige uma nova versao do protocolo. A versao do SDD pode avancar antes do
software, desde que a diferenca esteja registrada na matriz.

Os termos usados neste documento sao:

- **Implementado:** codigo, testes e documentacao estao coerentes.
- **Parcial:** existe codigo, mas parte do requisito ainda falta.
- **Proposto:** existe um desenho tecnico, mas nao existe implementacao.
- **Planejado:** trabalho futuro ainda sem desenho fechado.
- **Futuro:** visao de longo prazo que nao deve ser implementada na etapa atual.

---

# 0.1 Baseline MM1 v1 e extensao de descritor

O protocolo binario atualmente implementado e MM1 v1. O pacote local possui o
seguinte envelope, documentado tambem em
[`docs/transmission-descriptor.md`](../docs/transmission-descriptor.md):

```text
magic(2) | version(1) | media_type(1) | codec(1) | flags(1)
| image_id(2) | fragment_number(2) | total_fragments(2)
| width(2) | height(2) | levels(2) | payload_length(1)
| payload(P) | crc16(2)
```

O cabecalho tem 19 bytes, todos os inteiros usam ordem de rede e o CRC-16/
CCITT-FALSE cobre cabecalho e payload. O pacote completo tem `P + 21` bytes.
Nenhum campo, tamanho ou significado desta estrutura pode ser alterado
silenciosamente.

O caminho legado coloca dados codificados diretamente no payload do primeiro
fragmento. A Etapa A especifica uma extensao opcional: um marcador, um
comprimento e um descritor compacto podem preceder os dados no payload do
primeiro fragmento. O cabecalho v1 continua igual e os fragmentos seguintes
continuam usando o envelope v1.

```text
modo legado:
  header v1 | dados do fragmento 0 | CRC

modo com descritor:
  header v1 | marker | length | descriptor | dados do fragmento 0 | CRC
```

O modo com descritor exige receptor atualizado. Um receptor legado interpretaria
o prefixo como dados da imagem. Essa extensao nao e v2, mas tambem nao deve ser
apresentada como compatibilidade transparente. Os dois modos devem ser
identificados e testados separadamente.

A revisao da Issue #17 e o ADR 0004 substituem a proposta preliminar da Etapa A:
o descritor agora repete media_type, codec, dimensoes e levels, exigindo igualdade
com o header. O corpo v1 big-endian de 16 bytes inclui versao, flags reservadas,
esses metadados, encoded_length uint32 obrigatorio, compression=NONE e comprimento
de parametros extras zero. O prefixo `54 44 | 10 | corpo` ocupa 19 bytes.
`INLINE_DESCRIPTOR=0x04` em todos os pacotes seleciona explicitamente o modo,
sem heuristica sobre dados legados. TX continua legado por default; erros
estendidos nao fazem fallback. O contrato, limites e vetores normativos estao em
`docs/transmission-descriptor.md`; o estado do codigo esta na matriz.

---

# 1. Contexto e motivação

Redes baseadas em LoRa, como MeshCore, possuem limitações significativas de largura de banda, payload, airtime e capacidade de transmissão.

A transmissão de arquivos convencionais, como fotografias JPEG ou arquivos de áudio, pode ser impraticável devido ao volume de dados envolvidos.

Entretanto, podemos explorar técnicas de representação, compressão e codificação de informação para transmitir uma representação simplificada de imagens e áudio.

A ideia é desenvolver um protocolo especializado de mídia, inspirado em conceitos utilizados pelo SSTV (Slow Scan Television), mas adaptado para comunicação digital por pacotes em uma rede Mesh.

O objetivo não é reproduzir literalmente o SSTV analógico.

Queremos aproveitar sua filosofia:

> Sacrificar qualidade, resolução e velocidade para transmitir uma representação visual útil através de um canal de comunicação extremamente limitado.

---

# 2. Conceito geral

O projeto pretende desenvolver um sistema capaz de:

- Capturar ou selecionar uma imagem.
- Redimensionar a imagem.
- Reduzir sua profundidade de cor.
- Aplicar técnicas de compressão.
- Codificar a imagem em um formato otimizado para transmissão.
- Fragmentar os dados em pequenos pacotes.
- Transmitir os pacotes através de um canal de comunicação.
- Detectar corrupção de dados.
- Detectar fragmentos ausentes.
- Recuperar dados perdidos, quando possível.
- Reassemblar os fragmentos.
- Decodificar a imagem.
- Reconstruir a imagem no receptor.

Em uma fase futura, a mesma arquitetura poderá ser adaptada para transmissão de áudio.

---

# 3. Inspiração: SSTV

Um colega desenvolveu um protótipo não aberto que utiliza uma abordagem semelhante ao SSTV.

O SSTV tradicional transforma uma imagem em um sinal transmitido sequencialmente, permitindo que o receptor reconstrua a imagem progressivamente.

Nossa proposta é adaptar essa filosofia ao transporte digital por pacotes.

Em vez de gerar necessariamente um sinal de áudio SSTV, poderemos representar a imagem como uma sequência de dados binários, organizados em linhas, blocos ou fragmentos.

O protocolo deverá considerar:

- Representação da imagem.
- Codificação das linhas.
- Sincronização.
- Identificação da transmissão.
- Fragmentação.
- Reconstrução progressiva.
- Compressão.
- Detecção de erros.
- Recuperação de dados.
- Eficiência do payload.

---

# 4. Possíveis abordagens para codificação de imagens

## 4.1 JPEG em resolução extremamente reduzida

Uma abordagem inicial seria redimensionar a imagem e gerar um JPEG de qualidade extremamente baixa.

Vantagens:

- Implementação simples.
- Codec conhecido.
- Fácil comparação.
- Compatibilidade com ferramentas existentes.

Desvantagens:

- JPEG pode não ser eficiente para imagens muito pequenas.
- Possui overhead.
- A estrutura do arquivo pode consumir parte significativa do payload.
- Não necessariamente é ideal para imagens com grandes áreas homogêneas.
- A transmissão progressiva exigiria mecanismos adicionais.

JPEG poderá servir como baseline de comparação.

---

## 4.2 Grayscale e quantização

Uma imagem pode ser convertida para escala de cinza e representada utilizando poucos níveis de intensidade.

Exemplo:

- 2 níveis: preto e branco.
- 4 níveis.
- 8 níveis.
- 16 níveis.
- 256 níveis.

Quanto menor o número de níveis, menor o volume de informação.

Uma representação de 16 tons de cinza requer apenas 4 bits por pixel.

Exemplo:

Uma imagem de 64 × 64 pixels, com 16 tons de cinza:

64 × 64 × 4 = 16.384 bits

16.384 bits / 8 = 2.048 bytes

Portanto, uma imagem 64 × 64 pixels com 16 tons de cinza ocupa aproximadamente 2 KB antes de qualquer compressão adicional.

O registro de codecs, os identificadores e a forma de empacotamento estao
consolidados em [`docs/transmission-profile.md`](../docs/transmission-profile.md).
Grayscale packed permanece o codec de referencia implementado; RGB332 foi
aprovado como segundo codec da implementacao de referencia.

### 4.2.1 Experimento RGB332 da Issue #38

O experimento RGB332 foi aprovado como codec da implementacao de referencia
apos a validacao visual humana. Ele nao fecha a implementacao definitiva da
Issue #16, mas passa a existir como codec selecionavel sem alterar a estrutura
binaria do protocolo MM1 v1.

O contrato experimental e:

- um byte por pixel na ordem `RRRGGGBB`;
- pixels em ordem row-major;
- canais de entrada RGB em `0..255`, sem alpha;
- quantizacao `floor(red * 8 / 256)`, `floor(green * 8 / 256)` e
  `floor(blue * 4 / 256)`;
- reconstrução pelos niveis fixos `[0, 36, 73, 109, 146, 182, 219, 255]`
  para vermelho/verde e `[0, 85, 170, 255]` para azul;
- resize por amostragem inteira com a mesma regra do grayscale;
- dimensoes independentes dentro de `1..256` na API RGB332;
- cenarios executados somente em `32x32` e `64x64`;
- nenhuma compressao, padding, FEC ou transmissao progressiva.

O `codec_id = 0x02` passa a integrar o registro de codecs. No envelope MM1 v1,
`levels=0` e reservado para indicar que esse campo nao se aplica ao RGB332;
nenhum byte ou campo do cabecalho foi alterado. O round-trip pode ocorrer em
memoria, no caminho MM1 local ou no harness UDP experimental, cujo
enquadramento proprio nao e MM1. A contagem de fragmentos e o custo do
envelope MM1 sao calculados com payload de 64 bytes.

O contrato de codec e independente do transporte: a aplicacao cliente codifica
e decodifica, enquanto o MM1 legado fragmenta, valida o envelope/CRC e
reassembla bytes opacos. `codec=0x01` com `levels=16` identifica Grayscale16;
`codec=0x02` com `levels=0` identifica RGB332; `codec=0x03` com `levels=0`
identifica AVIF no modo legado. O descritor inline v1 valida somente Grayscale
packed e RGB332 por exigirem comprimento derivavel. Codecs futuros precisam de
registro proprio, e nenhum ID adicional ou semantica nova e atribuido nesta
etapa.

As aplicacoes devem permitir selecionar explicitamente `grayscale` ou `rgb332`.
O default continua sendo grayscale e os parametros `levels` nao devem ser
aplicados ao RGB332.

---

## 4.3 Redimensionamento

O redimensionamento é provavelmente uma das técnicas mais importantes.

Possíveis resoluções iniciais:

- 8 × 8
- 16 × 16
- 32 × 32
- 64 × 64
- 128 × 128

Nesta etapa, cada dimensao deve ser independente e respeitar o limite de 256
pixels. As APIs dos codecs atuais aplicam essa validacao em metadata e encoder.
O AVIF Tiled usa tiles para a representação espacial; dimensoes maiores que
256 continuam fora desta etapa.

O sistema deverá permitir experimentar diferentes resoluções dentro desse
limite e avaliar o equilíbrio entre:

- Qualidade visual.
- Tamanho da imagem.
- Quantidade de fragmentos.
- Tempo de transmissão.

---

## 4.4 RLE — Run-Length Encoding

RLE é uma técnica que representa sequências de valores repetidos de forma compacta.

Exemplo:

Dados originais:

```text
0000000000000000
```

Representação RLE:

```text
16 zeros
```

Em imagens, grandes áreas homogêneas podem ser representadas eficientemente.

RLE poderá ser particularmente útil em:

- Imagens monocromáticas.
- Imagens com poucos tons.
- Desenhos.
- Mapas.
- Diagramas.
- Imagens com áreas uniformes.

---

## 4.5 Delta encoding

Delta encoding representa diferenças entre valores.

Em vez de transmitir todos os pixels de uma linha, podemos transmitir diferenças entre pixels consecutivos.

Exemplo:

Valores:

```text
00 100 101 101 102 102 102
100 0 1 0 1 0 0
```


Dependendo da estratégia de codificação, as diferenças podem ser representadas de forma mais compacta.

Também podemos explorar diferenças entre linhas consecutivas.

Se duas linhas forem semelhantes, talvez não seja necessário transmitir todos os seus valores novamente.

---

## 4.6 Codificação por linhas

Uma imagem poderia ser organizada em linhas.

Exemplo:

```text
Linha 0: dados codificados
Linha 1: dados codificados
Linha 2: dados codificados
Linha 3: dados codificados
```


O receptor poderia reconstruir progressivamente a imagem.

Essa abordagem tem inspiração conceitual no SSTV.

Cada linha ou conjunto de linhas poderia ser identificado e transmitido independentemente.

Isso permitiria:

- Reconstrução progressiva.
- Recuperação parcial.
- Identificação de linhas ausentes.
- Retransmissão seletiva.
- Melhor controle da transmissão.

---

# 5. Transmissão progressiva

Uma possibilidade particularmente interessante é permitir que o receptor visualize a imagem antes de receber todos os dados.

Por exemplo:

1. Transmitir uma representação extremamente pequena.
2. Reconstruir uma imagem inicial.
3. Transmitir refinamentos.
4. Aumentar gradualmente a resolução.
5. Refinar tons e detalhes.

Exemplo conceitual:

```text
Imagem original
|
v
8 x 8
|
v
16 x 16
|
v
32 x 32
|
v
64 x 64
```


O receptor poderia apresentar uma imagem inicialmente rudimentar que ganha definição à medida que novos pacotes são recebidos.

Se a transmissão for interrompida, ainda existirá uma imagem aproximada.

Essa estratégia pode ser mais interessante do que exigir a recepção de todos os fragmentos de um JPEG antes de exibir qualquer coisa.

---

# 6. Fragmentação

Uma imagem completa provavelmente não caberá em uma única mensagem MeshCore.

Portanto, será necessário dividir a imagem em fragmentos.

Exemplo:

```text
Imagem codificada
|
v
+------------------+
| Fragmento 1      |
+------------------+
| Fragmento 2      |
+------------------+
| Fragmento 3      |
+------------------+
| Fragmento 4      |
+------------------+
| Fragmento 5      |
+------------------+
| ...              |
+------------------+
```


O receptor deverá saber:

- A qual imagem pertence cada fragmento.
- A posição do fragmento.
- Quantos fragmentos existem.
- Se o fragmento está íntegro.
- Se algum fragmento está ausente.
- Se o fragmento foi recebido duplicadamente.

---

# 7. Identificação de fragmentos

Cada fragmento deverá possuir algum tipo de identificação.

O exemplo abaixo e uma representacao conceitual anterior. No MM1 v1 atual,
`image_id`, `fragment_number` e `total_fragments` sao campos de `Packet`,
documentados na secao 0.1 e no contrato do descritor. O nome historico `image_id`
corresponde ao identificador da transmissao no caminho atual.

Proposta conceitual:

```text
IMG:
image_id: 0x1234
fragment_number: 7
total_fragments: 24
payload: [...]
crc: [...]
```


Campos possíveis:

| Campo | Finalidade |
|---|---|
| Image ID | Identificar a imagem |
| Fragment Number | Identificar a posição do fragmento |
| Total Fragments | Informar o número total de fragmentos |
| Payload | Dados da imagem |
| CRC | Verificar integridade |

O protocolo deverá considerar cuidadosamente o overhead.

Cada byte utilizado no cabeçalho é um byte que não transporta informação útil da imagem.

O cabeçalho deverá ser otimizado depois que conhecermos as limitações reais do transporte MeshCore.

---

# 8. CRC — Cyclic Redundancy Check

**Status atual: IMPLEMENTADO no protocolo versao 1.**

O codigo usa CRC-16/CCITT-FALSE por pacote. O valor e calculado sobre o
cabecalho e o payload, anexado em dois bytes e validado antes da reassemblagem.
O vetor `123456789` produz `0x29B1`. A implementacao esta em
`src/meshmedia_lab/protocol/crc.py` e o teste de referencia esta em
`tests/unit/test_protocol.py`. A parametrizacao completa e discutida em
[`docs/error-control.md`](../docs/error-control.md).

CRC significa Cyclic Redundancy Check.

É um mecanismo matemático utilizado para detectar corrupção de dados durante a transmissão.

O CRC não corrige erros.

Ele permite detectar que os dados recebidos provavelmente não são iguais aos dados transmitidos.

Exemplo conceitual:

Dados:

```text
01 02 03 04 05 06
```

CRC calculado:

```text
A7 3C
```


Pacote:

```text
+-----------------------+----------+
| Dados                 | CRC      |
+-----------------------+----------+
| 01 02 03 04 05 06     | A7 3C    |
+-----------------------+----------+
```


O receptor calcula novamente o CRC sobre os dados recebidos.

Se o resultado for igual ao CRC recebido:

- Os dados provavelmente estão íntegros.

Se o resultado for diferente:

- Os dados foram corrompidos.
- O fragmento deverá ser descartado.
- O sistema poderá solicitar retransmissão, se essa funcionalidade existir.

O CRC ja esta implementado e testado por pacote. O requisito de valida-lo por
fragmento permanece parte do comportamento do protocolo inicial.

Isso permite detectar corrupção sem precisar invalidar necessariamente toda a imagem.

---

# 9. Recuperação de erros

**Status atual: contrato abstrato FEC, Reed-Solomon e integracao FEC opt-in
TX/RX implementados; retransmissao ainda nao implementada.**

O caminho legado do MVP descarta pacotes invalidos e exige todos os fragmentos
para concluir a imagem. O modo FEC experimental opt-in pode recuperar erasures
dentro dos limites do algoritmo e exige RX atualizado.

Na WebApp, o `Transmission Pacer` controla somente o intervalo entre operações
seriais. Ele usa sinais locais observáveis (timeout e falha contextual de
drenagem) para backoff limitado no modo adaptativo. Erros Companion não
classificados, erros permanentes, de configuração e desconexões não geram
recuperação automática. A resposta `OK`
do Companion continua significando aceitação local, não entrega RF.
`maxConsecutiveErrors` é um limite rígido de adaptações: após ser atingido,
novos sinais transitórios não aumentam o intervalo até um sucesso ou reset.

ACK, atraso de ACK e fragmentos confirmados pelo destino são sinais futuros; o
pacer não depende deles e não decide retransmissões.

Existem diferentes estratégias para lidar com perda ou corrupção de pacotes.

## 9.1 Sem retransmissão

O receptor reconstrói a imagem utilizando os fragmentos disponíveis.

Fragmentos ausentes poderão resultar em regiões incompletas.

Vantagens:

- Menor tráfego.
- Menor latência.
- Não exige canal de retorno.

Desvantagens:

- Imagens incompletas.
- Qualidade reduzida.
- Não recupera dados perdidos.

---

## 9.2 Retransmissão seletiva

O receptor identifica fragmentos ausentes e solicita somente aqueles.

Exemplo:
Fragmentos transmitidos:

```text
[01] [02] [03] [04] [05] [06] [07] [08]
```

Fragmentos recebidos:

```text
[01] [02] [03] [--] [05] [06] [07] [08]
```


O receptor solicita:

```text
NACK: fragmento 04
```


O transmissor retransmite somente o fragmento 4.

Vantagens:

- Não retransmite toda a imagem.
- Recuperação eficiente.

Desvantagens:

- Requer canal de retorno.
- Gera tráfego adicional.
- Pode aumentar significativamente o tempo de transmissão.
- Em uma rede Mesh, o mecanismo de retorno também pode consumir recursos.

---

## 9.3 FEC — Forward Error Correction

**Status atual: implementado como extensao experimental opt-in; nao altera o
header MM1 v1, o CRC ou o caminho legado.**

FEC significa Forward Error Correction.

É uma técnica que introduz redundância nos dados transmitidos para permitir que o receptor recupere informações perdidas ou corrompidas sem solicitar retransmissão.

Exemplo conceitual:

Dados:

```text
D1 D2 D3 D4 D5
```

Redundância:

```text
P1 P2
```


Dependendo do algoritmo utilizado, alguns dados poderão ser recuperados mesmo quando determinados fragmentos não forem recebidos.

---

# 10. Reed-Solomon

**Status atual: experimento standalone e integracao opt-in implementados; nao ha
configuracao FEC no corpo do Transmission Descriptor v1.**

Uma tecnica de FEC implementada para avaliacao isolada e Reed-Solomon.

Reed-Solomon é utilizado em diversos sistemas de armazenamento e comunicação.

O objetivo será avaliar se é possível adicionar uma quantidade controlada de redundância e recuperar fragmentos perdidos.

Exemplo conceitual:

Dados:

```text
D1 D2 D3 D4 D5
```

Redundância:

```text
P1 P2
```


Dependendo da configuração, o receptor poderá reconstruir alguns fragmentos perdidos.

Precisaremos experimentar:

- Quantidade de dados por bloco.
- Quantidade de símbolos redundantes.
- Tamanho dos símbolos.
- Quantidade máxima de perdas recuperáveis.
- Overhead.
- Tempo de codificação.
- Tempo de decodificação.
- Impacto no tamanho total da transmissão.

### 10.1 Matriz experimental inicial

As configuracoes abaixo sao pontos de partida para afericao, nao parametros
definitivos do protocolo. Considerando simbolos em `GF(2^8)`:

| Configuracao | Dados | Redundancia | Taxa `k/n` | Erasures | Erros desconhecidos |
|---|---:|---:|---:|---:|---:|
| RS(32,28) | 28 simbolos | 4 simbolos | 87,5% | 4 | 2 |
| RS(32,24) | 24 simbolos | 8 simbolos | 75,0% | 8 | 4 |
| RS(32,20) | 20 simbolos | 12 simbolos | 62,5% | 12 | 6 |

Os limites seguem `2e + s <= n-k`, onde `e` representa erros desconhecidos e
`s` representa erasures conhecidas. A matriz precisa ser repetida com tamanho
de simbolo, tamanho de bloco, preenchimento e transporte explicitamente
definidos. Um simbolo pode ser um byte ou um vetor fixo de bytes; os dois casos
nao possuem o mesmo custo de airtime.

O plano de afericao completo esta em
[`docs/error-control.md`](../docs/error-control.md), com referencias a Reed e
Solomon e ao RFC 5510 em [`docs/references.md`](../docs/references.md).

A matriz que separa baseline, FEC, ambiente local e radio real esta em
[`docs/experiment-matrix.md`](../docs/experiment-matrix.md). Nenhum resultado
da matriz deve ser tratado como medicao de radio enquanto for obtido em memoria,
UDP ou simulacao.

Reed-Solomon poderá ser especialmente interessante em canais onde retransmissões são caras.

Entretanto, não devemos assumir que FEC será sempre melhor.

Precisaremos comparar:

- Transmissão sem FEC.
- Transmissão com retransmissão seletiva.
- Transmissão com Reed-Solomon.
- Combinação de FEC e retransmissão.

---

# 11. Simulador de canal

**Status atual: PARCIAL.**

O simulador implementado suporta perda independente por pacote, corrupcao de um
bit, limite de payload e sementes reproduziveis. Perda em rajadas, latencia,
jitter, duplicacao e interrupcao permanecem planejados.

Antes de utilizar rádios reais, devemos desenvolver um canal de comunicação simulado.

O simulador deverá permitir controlar:

- Perda aleatória de pacotes.
- Perda em rajadas.
- Corrupção de dados.
- Pacotes duplicados.
- Pacotes fora de ordem.
- Latência.
- Jitter.
- Interrupção da comunicação.
- Limite de payload.

Isso permitirá executar testes repetíveis.

Exemplos:

## Teste 001

- **Payload máximo:** 100 bytes
- **Perda:** 0%
- **Corrupção:** 0%
- **Latência:** 100 ms


## Teste 002

- **Payload máximo:** 100 bytes
- **Perda:** 10%
- **Corrupção:** 1%


## Teste 003

- **Payload máximo:** 100 bytes
- **Perda em rajadas:** 3 pacotes consecutivos


## Teste 004

- **Payload máximo:** 50 bytes
- **Perda:** 20%
- **FEC:** habilitado


## Teste 005

- **Payload máximo:** 50 bytes
- **Perda:** 20%
- **Retransmissão seletiva:** habilitada


O simulador permitirá comparar objetivamente os resultados.

Os testes 001 a 005 sao cenarios planejados. FEC, retransmissao seletiva,
latencia e perda em rajadas ainda nao podem ser executados pelo simulador atual.

---

# 12. Métricas

**Status atual: PARCIAL.**

O MVP local registra tamanho codificado, quantidade de pacotes enviados e
quantidade recebida. Overhead detalhado, airtime, recuperacao FEC, latencia e
qualidade comparativa ainda fazem parte do plano experimental.

Devemos registrar métricas em todos os testes.

| Métrica | Descrição |
|---|---|
| Original Size | Tamanho original da imagem |
| Encoded Size | Tamanho após codificação |
| Compressed Size | Tamanho após compressão |
| Number of Fragments | Número de fragmentos |
| Payload Size | Payload útil por fragmento |
| Header Overhead | Overhead dos cabeçalhos |
| CRC Overhead | Bytes utilizados para integridade |
| FEC Overhead | Bytes de redundância |
| Packet Loss | Pacotes perdidos |
| Recovery Rate | Dados recuperados |
| Transmission Time | Tempo total |
| Image Quality | Qualidade da imagem reconstruída |
| PSNR | Métrica de qualidade |
| SSIM | Métrica de qualidade estrutural |
| Airtime | Tempo de ocupação do canal |
| Retransmissions | Quantidade de retransmissões |

Essas métricas permitirão comparar codecs e configurações.

---

# 13. Arquitetura do laboratório

O laboratório deverá ser independente do MeshCore.

Arquitetura conceitual:

```mermaid
flowchart LR
    A[Imagem de entrada] --> B[Encoder]
    B --> C[Fragmentador]
    C --> D[Transmissor virtual]
    D --> E[Canal de comunicação]
    E --> F[Receptor virtual]
    F --> G[Reassemblagem]
    G --> H[Decoder]
    H --> I[Imagem reconstruída]

```

## Componentes:

### Image Source

Responsável por:

- Selecionar imagem.
- Carregar imagem.
- Validar formato.
- Preparar imagem para codificação.

### Encoder

Responsável por:

- Redimensionamento.
- Conversão para grayscale.
- Quantização.
- Compressão.
- Codificação por linhas ou blocos.
- Delta encoding.
- RLE.
- Preparação da representação final.

### Fragmenter

Responsável por:

- Dividir os dados em fragmentos.
- Gerar identificadores.
- Criar cabeçalhos.
- Numerar fragmentos.
- Calcular CRC.

### Transmitter

Responsável por:

- Enviar fragmentos.
- Controlar sequência.
- Gerenciar buffers.
- Simular transmissão.

### Transmission Pacer

Componente independente da WebApp, do codec, do protocolo MM1 e da fila serial.
Calcula o intervalo entre operações, aplica jitter e, no modo `ADAPTIVE`,
ajusta gradualmente o intervalo com backoff limitado e recuperação após uma
janela de estabilidade. O pacing ocorre fora da seção crítica da fila serial:
não bloqueia a fila nem impede a recepção/drenagem de mensagens.

### Channel Simulator

Responsável por:

- Perda.
- Corrupção.
- Latência.
- Jitter.
- Reordenação.
- Duplicação.
- Limites de payload.

### Receiver

Responsável por:

- Receber fragmentos.
- Validar cabeçalhos.
- Validar CRC.
- Detectar duplicatas.
- Identificar fragmentos ausentes.
- Armazenar fragmentos.

### Reassembler

Responsável por:

- Reunir os fragmentos.
- Ordenar os dados.
- Detectar transmissão incompleta.
- Solicitar retransmissões.
- Aplicar FEC, quando disponível.

### Decoder

Responsável por:

- Decodificar a representação.
- Reconstruir pixels.
- Gerar imagem.
- Avaliar qualidade.


# 14. Separação entre Codec, Protocolo e Transporte

Uma decisão arquitetural importante será manter os componentes independentes.

```text
+------------------------------------------+
|             Aplicação TX                |
|                                          |
| Seleciona imagem / configura envio       |
+--------------------+---------------------+
                     |
                     v
+------------------------------------------+
|                 MEDIA CODEC              |
|                                          |
| Resize · Grayscale · Quantização         |
| RLE · Delta · Compressão                 |
| Reed-Solomon                             |
+--------------------+---------------------+
                     |
                     v
+------------------------------------------+
|                PROTOCOLO                |
|                                          |
| Header · Fragmentação · CRC              |
| Sequenciamento · ACK · FEC               |
+--------------------+---------------------+
                     |
                     v
+------------------------------------------+
|             TRANSPORT ADAPTER            |
|                                          |
| Transporte local inicialmente            |
| MeshCore posteriormente                  |
+--------------------+---------------------+
                      |
                      v
                 Transmissor
```

O receptor deverá possuir arquitetura inversa.

Na WebApp, o `Transmission Pacer` fica entre o adaptador e o ciclo de envio:
`sendChannelData()` é aguardado e concluído antes do intervalo, enquanto cada
comando ocupa a fila serial individualmente. Durante a espera, a fila pode
executar drenagens e outras operações compatíveis.

Essa separação permitirá:

- Alterar codecs sem alterar o protocolo.
- Alterar o transporte sem alterar o codec.
- Testar o protocolo independentemente do rádio.
- Comparar diferentes algoritmos.
- Desenvolver uma integração futura com MeshCore.
- Reutilizar componentes para áudio.

# 15. Stack sugerida para o laboratório

## Linguagem

Python.

Motivos:

- Desenvolvimento rápido.
- Facilidade de experimentação.
- Grande quantidade de bibliotecas de imagem.
- Facilidade para criar simuladores.
- Facilidade para executar benchmarks.
- Facilidade para automatizar testes.

## Processamento de imagens

Possíveis bibliotecas:

- Pillow.
- NumPy.

## Interface gráfica

PySide6 / Qt.

Uma interface gráfica poderá permitir:

- Seleção de imagens.
- Configuração do codec.
- Configuração de resolução.
- Configuração de quantização.
- Configuração de payload.
- Configuração de perda de pacotes.
- Configuração de FEC.
- Início da transmissão.
- Visualização progressiva.
- Visualização da imagem reconstruída.
- Comparação entre original e reconstruída.
- Exibição de métricas.

## Testes

- pytest.
- Testes automatizados.
- Testes de integração.
- Benchmarks.
- Testes de corrupção.
- Testes de perda.
- Testes de recuperação.

# 16. Aplicação transceptora

A arquitetura futura deverá separar transmissão e recepção.

## Transmissor

```text
Imagem
  |
  v
Codec
  |
  v
Fragmentação
  |
  v
Protocolo
  |
  v
Transport Adapter
  |
  v
MeshCore
```

## Receptor

```text
MeshCore
  |
  v
Transport Adapter
  |
  v
Protocolo
  |
  v
Reassemblagem
  |
  v
Decoder
  |
  v
Imagem reconstruída
```

O transmissor e o receptor poderão ser aplicações independentes.

Também poderá existir uma aplicação integrada com ambos os modos.

# 17. Integração MeshCore via Companion

**Status atual: integração WebApp/Companion por Web Serial e Web Bluetooth
parcialmente implementada; validação física, entrega fim a fim e transporte
confiável continuam futuras.**

A WebApp usa `@liamcottle/meshcore.js` por Web Serial ou Web Bluetooth para
operações binárias de envio e recepção. O ciclo local distingue `queued`,
`submitted`, `accepted` e `not-confirmed`; `accepted` é somente a resposta local
`OK` do Companion.
O `Transmission Pacer` controla o espaçamento entre comandos sem modificar os
bytes MM1. Isso não confirma entrega ao destino, não implementa ACK/NACK,
retransmissão ou reverse-path.

O push `SendConfirmed` da biblioteca é um ACK de mensagens diretas com
expectativa registrada pelo Companion. Ele não é emitido como confirmação dos
fragmentos `GRP_DATA` enviados pela WebApp. Como esses datagramas não carregam
identidade ou timestamp de aplicação, a imagem não possui ACK de destino
associável nesta etapa. A UI distingue aceitação local de entrega não
confirmada e não calcula tempo até ACK.

Os limites e formatos do transporte externo estao documentados em
[`docs/meshcore-reference.md`](../docs/meshcore-reference.md), com referencias
para a documentacao e o codigo oficiais do MeshCore. O documento distingue o
MTU bruto de 255 bytes, o payload MeshCore de ate 184 bytes e o limite de dados
de aplicacao de `GRP_DATA` de 165 bytes.

Não devemos começar modificando o firmware MeshCore.

Primeiro, desenvolveremos um protocolo independente.

Depois, criaremos um Transport Adapter.

Arquitetura futura:

```text
Aplicação TX/RX
       |
       | Protocolo binário próprio
       v
Firmware MeshCore customizado
       |
       | Pacotes LoRa
       v
Rede Mesh
```

## Possibilidades de integração:

### Alternativa A — Firmware original

A aplicação realiza:

- Codec.
- Fragmentação.
- Protocolo.
- Envio através da interface disponível do MeshCore.

Vantagens:

- Menor complexidade.
- Não exige modificar firmware.
- Bom para protótipo inicial.

Desvantagens:

- Possível overhead.
- Limitações de payload.
- Dependência das APIs existentes.
- Possível incompatibilidade com o transporte binário desejado.

### Alternativa B — Firmware customizado

A aplicação transmite dados através de uma interface específica.

O firmware poderá implementar:

- Payload binário.
- Fragmentação controlada.
- Buffer de transmissão.
- Priorização.
- Controle de retransmissão.
- Metadados.
- API específica de mídia.

### Alternativa C — Protocolo de mídia integrado ao firmware

Parte do protocolo poderá ser implementada diretamente no firmware.

```text
Aplicação
    |
    v
MeshCore Media Protocol
    |
    +-- Encoder
    +-- Fragmenter
    +-- FEC
    +-- Scheduler
    +-- Reassembly
    |
       v
LoRa
```

*Essa alternativa é mais ambiciosa e não deverá ser a primeira implementação.

# 18. Protocolo experimental

## Nome do protocolo

MM1 — MeshMedia v1

O protocolo deverá ser projetado para transportar mídia sobre canais com capacidade extremamente limitada.

## Tipos de mídia inicialmente previstos

```text
0x01 = IMAGE
0x02 = AUDIO
0x03 = TEXT
0x04 = TELEMETRY
```

O protocolo poderá possuir:

- Identificação da transmissão.
- Identificação do tipo de mídia.
- Número de sequência.
- Total de fragmentos.
- Payload.
- Flags.
- CRC.
- FEC.
- ACK/NACK.
- Retransmissão.

No MM1 v1 implementado, `IMAGE`, fragmentacao, flags de primeiro/ultimo
fragmento, extensao inline opcional (ADR 0004) e CRC estao no caminho funcional.
FEC tambem possui um modo opt-in experimental com `FLAG_FEC=0x08`; ACK/NACK e
retransmissao continuam propostas ou planos futuros.

# 19. Cabeçalho MM1 v1 e descritor inline opcional

O desenho abaixo era uma proposta conceitual inicial e nao deve ser usado como
descricao do wire format atual. O formato implementado e o de 19 bytes
documentado na secao 0.1 e em
[`docs/transmission-descriptor.md`](../docs/transmission-descriptor.md).

O envelope v1 atual e:

```text
magic(2) | version(1) | media_type(1) | codec(1) | flags(1)
| image_id(2) | fragment_number(2) | total_fragments(2)
| width(2) | height(2) | levels(2) | payload_length(1)
| payload(P) | crc16(2)
```

Todos os inteiros usam ordem de rede. O CRC-16/CCITT-FALSE cobre o cabecalho e
o payload. O pacote completo tem `P + 21` bytes.

A extensao opt-in para o primeiro payload e:

```text
header v1 | marker | descriptor_length | descriptor_body | dados | crc16
```

O marcador `54 44` e o comprimento `16` pertencem ao payload do primeiro
fragmento e nao alteram `FLAG_FIRST_FRAGMENT`. O descritor e opcional e usa
`INLINE_DESCRIPTOR=0x04` em todos os fragmentos. O modo legado continua default,
com dados diretamente no payload. O corpo e as validacoes estao na secao 0.1
e no contrato normativo do descritor. O RX exige igualdade de metadados,
comprimento exato e todos os fragmentos; dados invalidos nao geram imagem.

As flags atualmente implementadas sao:

```text
0x01 = FIRST_FRAGMENT
0x02 = LAST_FRAGMENT
0x04 = INLINE_DESCRIPTOR (extensao opt-in, ADR 0004)
0x08 = FEC (extensao opt-in experimental, Issues #21/#22)
```

`FLAG_FEC` nao altera o tamanho do header: ele seleciona um frame `FC` no
payload, que repete a configuracao, o bloco, o simbolo e os metadados de
comprimento. O modo FEC exige RX atualizado. `ACK_REQUIRED` permanece futuro.

# 20. Fases de desenvolvimento

## Fase 1 — Transmissão perfeita (IMPLEMENTADA NO MVP LOCAL)

Fluxo implementado:

```text
Encoder
    |
    v
Fragmenter
    |
    v
Receiver
    |
    v
Reassembler
    |
  v
Decoder
```

Sem perdas.

Sem corrupção.

Sem rádio.

Objetivo:

Garantir que uma imagem codificada possa ser transmitida e reconstruída corretamente.

## Fase 2 — Limites de payload (PARCIAL)

Testar diferentes tamanhos:

- 20 bytes.
- 40 bytes.
- 60 bytes.
- 80 bytes.
- 100 bytes.

Medir:

- Número de fragmentos.
- Overhead.
- Tempo de processamento.
- Tamanho total.

## Fase 3 — CRC (IMPLEMENTADA)

CRC por pacote implementado no formato binario atual.

Testar:

- Dados íntegros.
- Bit flip.
- Corrupção de vários bits.
- Corrupção do cabeçalho.
- Corrupção do payload.

Verificar:

- Detecção.
- Descarte.
- Recuperação.

## Fase 4 — Perda de pacotes (PARCIAL)

Simular:

- Perda aleatória.
- Perda em rajadas.
- Fragmentos consecutivos ausentes.
- Fragmentos iniciais ausentes.
- Fragmentos finais ausentes.

Avaliar a reconstrução da imagem.

## Fase 5 — Reed-Solomon (IMPLEMENTADA)

O contrato abstrato de FEC da Issue #19 esta implementado em
`src/meshmedia_lab/fec/`, com testes unitarios independentes de algoritmo.
A Issue #20 implementa `ReedSolomonEncoder` e `ReedSolomonDecoder` em
`src/meshmedia_lab/fec/reed_solomon.py`, com testes de vetores, erasures,
erros desconhecidos, padding e limites matematicos.

O algoritmo permanece separado do protocolo MM1, do CRC e dos transportes. A
identificacao de blocos e simbolos fica na camada de frames FEC, e nao dentro
do encoder Reed-Solomon.

Experimentar diferentes configurações.

Comecar por RS(32,28), RS(32,24) e RS(32,20), conforme a matriz da secao
10.1. Medir perdas aleatorias de 5%, 10%, 20% e 30%, perdas em rajada,
corrupcao separada, overhead, airtime, taxa de recuperacao e tempo de
codificacao e decodificacao.

Comparar:

- Sem FEC.
- FEC leve.
- FEC moderado.
- FEC agressivo.

Medir:

- Overhead.
- Recuperação.
- Tempo.
- Qualidade.
- Eficiência.

## Fase 5.1 — Pipeline FEC TX/RX (IMPLEMENTADA COMO EXTENSAO OPT-IN)

As Issues #21 e #22 implementam:

- particionamento dos bytes de grayscale ou RGB332 em blocos FEC;
- uso do `FecEncoder`/`FecDecoder` abstrato;
- producao de simbolos de origem e reparo com ordem e indices;
- frames `FC` dentro do payload MM1 v1, selecionados por `FLAG_FEC=0x08`;
- identificacao de transmissao, bloco e simbolo;
- preservacao de `encoded_length`, `original_length` e `padding_length`;
- tratamento de pacotes perdidos ou rejeitados pelo CRC como erasures;
- recuperacao local por memoria, UDP e simulacao de canal;
- falha explicita quando algum bloco nao possui simbolos suficientes.

O modo sem FEC continua sendo o default e seus vetores binarios permanecem
inalterados. A extensao nao e uma integracao MeshCore nem uma recomendacao de
parametros para producao.

## Fase 6 — Retransmissão seletiva (PLANEJADA; NAO INICIADA)

Implementar:

- ACK.
- NACK.
- Identificação de fragmentos faltantes.
- Retransmissão seletiva.
- Timeout.
- Limite de tentativas.

Comparar retransmissão com FEC.

## Fase 7 — Codec (PARCIAL)

Grayscale packed e RGB332 sao os codecs implementados nesta etapa. O registro
de parametros e a especificacao do RGB332 estao em
[`docs/transmission-profile.md`](../docs/transmission-profile.md). O harness
UDP separado continua experimental, mas o caminho MM1 local usa `codec=0x02`.

O limite de 256 x 256 e aplicado pelas APIs atuais, com testes para dimensoes
minimas, nao quadradas, o limite de 256 pixels e rejeicao de dimensoes maiores.

Experimentar:

- Grayscale.
- Quantização.
- RLE.
- Delta encoding.
- Codificação por linhas.
- Codificação por blocos.
- Dithering.
- Compressão.
- JPEG reduzido como baseline.

## Fase 8 — Transmissão progressiva (PARCIAL)

O framing tiled RLE e a entrega progressiva de tiles completos estao
implementados no caminho local. Refinamento entre resolucoes continua fora
desta etapa.

Possível sequência:

```text
8 × 8
  |
  v
16 × 16
  |
  v
32 × 32
  |
  v
64 × 64
```

Ou outra estratégia de refinamento.

## Fase 9 — Integração MeshCore (PARCIAL; validação física pendente)

O adaptador Web Serial/Companion, envio e recepção binários e o pacing local
foram implementados parcialmente na WebApp. A integração abaixo ainda exige
hardware identificado e não deve ser tratada como implementada:

Testar:

- Duas Heltec.
- Comunicação direta.
- Payload.
- Fragmentação.
- Airtime.
- RSSI.
- SNR.
- Perda.
- Latência.
- Entrega fim a fim e sinais de ACK.

Atraso de ACK e fragmentos confirmados pelo destino permanecem sinais futuros.

## Fase 10 — Firmware customizado (PLANEJADA; NAO INICIADA)

Somente depois de validar o protocolo.

Possíveis objetivos:

- Payload binário eficiente.
- API específica.
- Controle de buffers.
- Otimização de fragmentação.
- Scheduler.
- FEC.
- Integração nativa com mídia.

# 21. Possível extensão para áudio

Depois que o protocolo de imagens estiver validado, poderemos estudar áudio.

Uma tecnologia particularmente interessante é o Codec2.

Codec2 é um codec de voz de baixa taxa de bits, utilizado em aplicações de comunicação e radioamadorismo.

Possíveis caminhos:

- Codec2.
- Representação paramétrica de voz.
- Áudio extremamente reduzido.
- Transmissão de segmentos.
- Buffer.
- Reconstrução.
- Controle de erros.

A arquitetura deverá permitir que áudio e imagem compartilhem:

- Fragmentação.
- Protocolo.
- CRC.
- FEC.
- Transporte.
- Simulador de canal.
# 22. Arquitetura final conceitual

```mermaid
flowchart TD
    A[Aplicação de mídia] --> B[Media Encoder]

    B --> C[Image Codec]
    B --> D[Audio Codec]

    C --> E[Media Protocol]
    D --> E

    E --> F[Fragmentation]
    F --> G[CRC]
    G --> H[FEC]
    H --> I[Transport Adapter]

    I --> J[MeshCore]

    J --> K[LoRa / Mesh Network]

    K --> L[MeshCore Receiver]

    L --> M[Transport Adapter]

    M --> N[Media Protocol Receiver]

    N --> O[Reassembly]

    O --> P[Error Recovery]

    P --> Q[Image Decoder]
    P --> R[Audio Decoder]

    Q --> S[Reconstructed Image]
    R --> T[Reconstructed Audio]
```

# 23. Princípios do projeto

## 23.1 Independência do transporte

O codec não deverá depender do MeshCore.

No caminho legado, o MM1 tambem nao deve depender da implementacao interna de
um codec: payloads codificados sao bytes opacos para fragmentacao,
reassemblagem, CRC e transporte. A aplicacao receptora e responsavel por
selecionar e executar o decoder indicado pelos metadados.

## 23.2 Independência do codec

O protocolo deverá permitir diferentes codecs.

## 23.3 Testabilidade

Todo componente deverá ser testável localmente.

## 23.4 Reprodutibilidade

Os testes deverão permitir reproduzir exatamente as mesmas condições.

## 23.5 Eficiência

Minimizar:

- Payload.
- Overhead.
- Airtime.
- Número de fragmentos.
- Retransmissões.
- Consumo de energia.

## 23.6 Resiliência

O sistema deverá funcionar mesmo com:

- Perda.
- Corrupção.
- Duplicação.
- Reordenação.
- Interrupções.

O pacing adaptativo deve reagir somente a sinais locais identificáveis, com
backoff limitado e recuperação gradual; não deve converter aceitação local em
entrega nem introduzir retransmissão implícita.

## 23.7 Progressividade

Sempre que possível, o receptor deverá ser capaz de produzir uma representação útil antes da recepção completa.

# 24. Primeira versão do MVP

A primeira implementação deverá ser deliberadamente simples.

## Encoder

### Entrada

Imagem.

### Processamento

1. Redimensionar para 32 × 32.
2. Converter para grayscale.
3. Quantizar para 16 tons.
4. Representar cada pixel com 4 bits.
5. Aplicar RLE opcional.
6. Gerar dados binários.

## Fragmenter

1. Dividir em fragmentos.
2. Identificar a transmissão.
3. Numerar fragmentos.
4. Adicionar cabeçalho.
5. Calcular CRC.

## Channel Simulator

1. Configurar payload máximo.
2. Configurar perda.
3. Configurar corrupção.
4. Configurar latência.
5. Configurar reordenação.

## Receiver

1. Receber.
2. Validar CRC.
3. Detectar duplicatas.
4. Armazenar fragmentos.
5. Identificar ausentes.

## Reassembler

1. Reunir os fragmentos.
2. Reordenar.
3. Validar completude.

## Decoder

1. Decodificar RLE, se utilizado.
2. Reconstruir pixels.
3. Gerar imagem.

# 25. Objetivo inicial de desempenho

Não estabeleceremos inicialmente uma meta fixa de qualidade ou tempo.

O objetivo será obter uma baseline.

Exemplo de resultados que queremos produzir:

| Codec | Resolução | Tons | Bytes | Fragmentos | Tempo | PSNR |
|---|---|---|---|---|---|---|
| Raw grayscale | 32×32 | 256 | | | | |
| Quantized | 32×32 | 16 | | | | |
| RLE | 32×32 | 16 | | | | |
| Delta | 32×32 | 16 | | | | |
| JPEG | 32×32 | - | | | | |

A partir dos resultados, escolheremos a abordagem mais adequada.

# 26. Decisões ainda em aberto

Precisaremos investigar:

- Qual payload útil realmente estará disponível no MeshCore?
- Qual é o overhead das mensagens?
- Qual resolução mínima produz uma imagem útil?
- Quantos tons de cinza são necessários?
- RLE funciona bem para as imagens que queremos transmitir?
- Delta encoding é eficiente?
- Codificação por linhas é vantajosa?
- Qual e o custo do CRC-16/CCITT-FALSE nas diferentes cargas?
- Reed-Solomon vale o overhead?
- Qual proporção de FEC?
- Como futuras revisoes do descritor poderao representar blocos/simbolos FEC
  sem modificar silenciosamente o contrato v1 do descritor? A implementacao
  atual usa frames `FC` separados e nao altera o descritor v1.
- Quais politicas adicionais de multiplexacao e timeout absoluto serao
  necessarias alem da fila limitada e timeout de inatividade do RX local?
- Retransmissão seletiva é melhor?
- Como evitar que transmissões longas monopolizem o canal?
- Como o protocolo se comportará em uma rede Mesh com múltiplos saltos?
- Qual será o impacto de retransmissões em airtime?
- Como adaptar a codificação conforme RSSI/SNR?
- É possível transmitir refinamentos progressivos?
- Como implementar buffers no firmware?
- Como transportar payload binário através das interfaces MeshCore existentes?
- Qual será a forma futura de expor atraso de ACK e fragmentos confirmados pelo
  destino sem acoplar esses sinais ao pacer atual?
- Para um canal privado, `GRP_DATA` deve ser preferido a `TXT_MSG` ou ambos
  precisam ser comparados no firmware identificado?
- Será necessário customizar o firmware?
- Qual será o mecanismo de descoberta e identificação de transmissões?

O `GRP_DATA` e o candidato natural para transportar bytes MM1 em um canal
privado, enquanto `TXT_MSG` permanece uma alternativa textual a ser analisada.
Essa escolha ainda nao foi aprovada e nao autoriza qualquer adaptador MeshCore.
O material criptografico deve permanecer sob responsabilidade do MeshCore; nao
deve ser transmitido no payload MM1.

O CRC atual ja possui uma decisao registrada: CRC-16/CCITT-FALSE por pacote,
com os parametros descritos em [`docs/error-control.md`](../docs/error-control.md)
e no ADR 0001. A matriz de experimentos deve medir seu custo, nao reabrir
silenciosamente a escolha do algoritmo.

# 27. Próximo passo

O contrato inline da Issue #17 foi revisto apos a PR #42 (ADR 0004). O proximo
passo e revisar a entrega do descritor, seus testes negativos e a compatibilidade
legada antes de encerrar #17, #18 e o agrupador #5. A matriz diferencia a
implementacao na branch da integracao revisada ao master.

Reed-Solomon standalone e o pipeline FEC local foram implementados nas Issues
#20, #21 e #22. A extensao usa MM1 v1 somente em modo opt-in e nao autoriza
automaticamente a integracao MeshCore. RGB332 permanece selecionavel em ambos
os modos conforme a secao 4.2.1, sem obrigar descritor.

O objetivo de longo prazo continua sendo criar e validar o projeto de
laboratorio independente do MeshCore.

Plano historico do MVP (componentes basicos ja existem; nao reimplementar):

1. Estrutura do projeto.
2. Image Encoder.
3. Fragmenter.
4. Receiver.
5. Reassembler.
6. Decoder.
7. Simulador de canal.
8. CRC.
9. Testes automatizados.
10. Métricas.

Inicialmente, não implementar Reed-Solomon, retransmissão ou codecs avançados.

Primeiro precisamos garantir que o pipeline básico funcione.

Depois introduziremos perda, corrupção e recuperação gradualmente.

# 28. Visão do projeto

O objetivo de longo prazo é desenvolver um protocolo de mídia extremamente eficiente para redes Mesh de baixa largura de banda.

A primeira aplicação será transmissão de imagens.

O projeto poderá evoluir para:

- Imagens.
- Áudio.
- Telemetria.
- Mensagens multimídia.
- Transmissão progressiva.
- Aplicações de emergência.
- Comunicação offline.
- Radioamadorismo.

A abordagem será experimental e orientada por métricas.

Não assumiremos que determinado codec ou algoritmo é o melhor.

Testaremos, mediremos e compararemos.

A implementação inicial será feita em Python para permitir rápida experimentação.

Após validação, o protocolo poderá ser adaptado para MeshCore, incluindo eventualmente modificações no firmware para otimizar o transporte binário e a utilização do payload LoRa.

**Projeto:** MeshMedia Lab

**Objetivo:** Transmitir representações úteis de imagens e áudio através de redes Mesh de baixa largura de banda, com máxima eficiência, resiliência e mínimo overhead.


---

# 29. Aplicação web browser-only TX/RX — arquitetura-alvo

**Status:** objetivo arquitetural com execução incremental; a primeira PoC
serial/texto é uma entrega separada da futura transmissão de imagens MM1.
**Rastreabilidade:** [Issue #39 — Aplicação web local para transmissão e recepção de imagens MM1 via MeshCore](https://github.com/FernandoPucci/meshmedia-lab/issues/39).

O objetivo de produto do MeshMedia Lab é oferecer uma aplicação web estática,
publicada em HTTPS, permitindo preparar, transmitir, receber e visualizar
imagens MM1 sem modificar inicialmente o firmware MeshCore da Heltec V3 nem o
aplicativo oficial.

Duas estações independentes participam do fluxo. Cada uma abre a mesma URL em
seu próprio navegador e conecta uma Heltec V3 por USB ou Bluetooth, usando o
firmware MeshCore Companion correspondente. Uma instância pode atuar como
transmissor (TX) e a outra como receptor (RX).

## 29.1 Estação transmissora

A interface TX deverá permitir:

1. Selecionar Web Bluetooth/BLE ou Web Serial/USB e solicitar acesso ao
   Companion correspondente da Heltec V3.
2. Carregar uma imagem local e apresentar uma pré-visualização.
3. Selecionar dimensões de saída, inicialmente dentro do limite vigente de
   até 256 x 256 pixels para todos os codecs atuais (por exemplo, 32 x 32,
   64 x 64, 128 x 128 ou 256 x 256).
4. Selecionar grayscale/preto e branco ou representação colorida, respeitando
   os limites específicos de cada codec. No estado atual, grayscale aceita até
   grayscale, RGB332 e AVIF/AVIF Tiled até 256 x 256.
5. Configurar parâmetros explícitos de codificação e payload.
6. Selecionar o canal/grupo privado MeshCore de destino.
7. Calcular uma estimativa antes do envio, usando os bytes efetivamente
   produzidos pelo codec, overhead MM1, fragmentação e limites conhecidos do
   adaptador. Exibir pelo menos tamanho codificado e quantidade estimada de
   mensagens; distinguir estimativas de medições reais.
8. Solicitar confirmação e iniciar a transmissão, apresentando progresso,
    contadores e erros.

O ciclo de envio usa o `Transmission Pacer`, configurável pelas estratégias
`FIXED`, `JITTER` e `ADAPTIVE`. Os defaults experimentais são intervalo inicial
de 2 s, limites de 1–10 s, jitter de 20%, backoff 1,5, recuperação 0,9,
janela estável de 5 operações e máximo de 5 erros consecutivos. O pacer expõe
intervalo atual/aplicado, motivo, erros consecutivos e estabilidade para
diagnóstico. O intervalo ocorre fora da fila serial e não impede recepção.
Nesta etapa, a UI não expõe esses parâmetros: `FIXED` é o comportamento
operacional padrão; `JITTER` e `ADAPTIVE` permanecem exercitáveis pela API
interna do adaptador e pelos testes, sem misturar pacing à configuração MM1.

Na recepção, `pathLen=0xff` informa rota direta sem quantidade de hashes; os
demais valores carregam a quantidade codificada de hashes do caminho. A UI
mostra essa quantidade apenas quando os fragmentos concordam e, nos demais
casos, mostra `Hashes de caminho: não informado`. Os hashes e a rota completa não são
expostos pelo Companion.

A estimativa não deve usar apenas uma fórmula aproximada baseada na resolução:
deve executar o caminho de preparação/codificação e considerar os limites
efetivos de cada camada, inclusive eventuais cabeçalhos e restrições do
transporte MeshCore.

Na PoC inicial, a página deve exibir no topo um campo de nome do usuário
editável em tamanho destacado e um botão explícito `OK`. O campo aceita texto
Unicode, incluindo emoticons, e permanece apenas local até a confirmação. Ao
clicar em `OK` com a conexão ativa, o adaptador deve usar o comando Companion
`SET_ADVERT_NAME` para gravar o nome no firmware. O nome não é persistido pelo
navegador, não é incluído na mensagem de texto e não altera o protocolo MM1.
Antes do envio, a interface deve rejeitar nomes vazios, caracteres proibidos pelo
firmware e nomes acima de 31 bytes UTF-8.
Após conectar, a interface deve ler o `SELF_INFO` do Companion e exibir o nome
efetivamente gravado no firmware em um título destacado. Depois de uma
alteração confirmada, esse título deve ser atualizado com o valor retornado pelo
comando; ao desconectar, deve indicar que o nome não está disponível.

## 29.2 Estação receptora

A interface RX deverá permitir:

1. Selecionar Web Bluetooth/BLE ou Web Serial/USB e solicitar acesso ao
   Companion correspondente da Heltec V3 receptora.
2. Monitorar mensagens recebidas no canal privado configurado.
3. Identificar pacotes MM1 e validar integridade antes da reassemblagem.
4. Reassemblar fragmentos e decodificar a imagem usando os metadados recebidos,
   sem depender de configurações ocultas compartilhadas com o TX.
5. Apresentar a imagem reconstruída na própria página web, com progresso,
   estado da transmissão e diagnóstico de fragmentos ausentes ou inválidos.
6. Exibir, a partir do primeiro pacote MM1 válido recebido, o identificador da
   imagem, codec, versão, tipo de mídia, dimensões, níveis e contagem esperada
   de fragmentos. Registrar no diagnóstico local a data e hora de cada evento
   de recepção.
7. Validar cada pacote recebido uma vez e acumular somente fragmentos únicos.
   A reassemblagem/decodificação deve ser executada quando a contagem de
   fragmentos únicos atingir o total informado, não a cada pacote parcial.
8. Se a transmissão ficar sem novos fragmentos por tempo suficiente para
   caracterizar inatividade, manter os dados parciais e informar no quadro de
   recepção quais fragmentos estão faltando. Essa indicação não é
   retransmissão nem altera o wire format MM1.
9. Quando houver dados suficientes para posicionar os fragmentos, exibir uma
   prévia parcial usando o codec existente, preencher áreas sem dados com um
   valor neutro e marcar claramente que a imagem não está completa. Essa prévia
   é apenas diagnóstico local; não substitui a imagem reconstruída nem cria
   transmissão progressiva.
10. Permitir salvar/exportar a imagem reconstruída.

## 29.3 Arquitetura lógica

A aplicação será uma **WebApp estática, browser-only**, publicada em GitHub
Pages (ou hospedagem estática HTTPS equivalente). Cada estação abre a mesma URL
em seu próprio navegador e conecta diretamente sua Heltec V3 por Web Serial/USB
ou Web Bluetooth/BLE, usando o firmware MeshCore Companion correspondente.

Não haverá backend, servidor localhost, processo Python instalado, Docker,
clone do repositório ou serviço auxiliar na máquina do usuário. O navegador
executará a interface, a preparação MM1 e a comunicação com o Companion.

```mermaid
flowchart LR
    subgraph TX["Estação TX — navegador"]
        TUI["WebApp hospedada<br/>upload, preview e parâmetros"]
        TCORE["Runtime Python no browser<br/>codec + protocolo MM1"]
        TTRANSPORT["Adaptador Web Serial/USB ou BLE<br/>MeshCore Companion"]
        TUI --> TCORE --> TTRANSPORT
    end
    subgraph RADIO["Rede MeshCore"]
        CH["Canal/grupo privado<br/>criptografia MeshCore"]
    end
    subgraph RX["Estação RX — navegador"]
        RTRANSPORT["Adaptador Web Serial/USB ou BLE<br/>MeshCore Companion"]
        RCORE["Runtime Python no browser<br/>MM1 + reassemblagem + codec"]
        RUI["WebApp hospedada<br/>progresso e imagem reconstruída"]
        RTRANSPORT --> RCORE --> RUI
    end
    TSERIAL <--> CH <--> RSERIAL
```

### 29.3.1 Reutilização obrigatória do codec existente

O codec já implementado em src/meshmedia_lab/codec/ é um componente
estabelecido do projeto e deverá ser **utilizado pela WebApp sem reescrita,
tradução ou modificação para atender ao frontend**.

- Não reimplementar grayscale, RGB332, empacotamento, limites ou regras de
  codificação/decodificação em JavaScript ou TypeScript.
- Não alterar arquivos, APIs públicas, vetores binários, semântica ou testes do
  codec como parte da construção da WebApp.
- Não criar uma segunda implementação do codec para navegador.
- A integração deve chamar a implementação Python existente. A hipótese
  técnica inicial é executar os módulos Python no navegador via Pyodide/WebAssembly,
  carregando o pacote existente e expondo uma pequena camada de integração
  JavaScript. A viabilidade deve ser comprovada em uma prova de conceito antes
  de assumir essa tecnologia como definitiva.
- O mesmo princípio de reutilização deve ser aplicado aos módulos de protocolo
  MM1 sempre que forem compatíveis com o runtime browser. Adaptadores e
  wrappers específicos do navegador devem ficar em uma camada nova, fora dos
  módulos existentes de codec.
- Se o runtime browser não conseguir executar o codec existente sem mudanças,
  interromper a implementação e apresentar alternativas para decisão humana.
  Não portar nem modificar o codec silenciosamente para contornar a limitação.

O codec deve continuar testável e utilizável independentemente da WebApp. Os
testes e vetores atuais permanecem como referência de conformidade.

O AVIF browser-only da Issue #77 e uma excecao experimental de runtime: o
navegador tenta as APIs nativas Canvas/`createImageBitmap` e, quando o Canvas
nao produz um contêiner AVIF real, usa o encoder AVIF WASM pinado
`@jsquash/avif@2.1.1`. Em ambos os casos, valida que os bytes sao um contêiner
AVIF antes de entrega-los ao MM1 executado pelo Pyodide. O encoder WASM e
carregado sob demanda, processa a imagem localmente e nao reescreve o codec
Python. Essa excecao nao altera o firmware nem o wire format MM1.

### 29.3.2 Hospedagem e execução no navegador

- Publicar os arquivos estáticos da aplicação em GitHub Pages, servidos por
  HTTPS. A página não deve depender de API/backend hospedado para processar
  imagens ou transmitir dados.
- Toda imagem selecionada, bytes codificados, fragmentos MM1, reassemblagem e
  decodificação devem ser processados localmente no navegador.
- O GitHub Pages entrega apenas HTML, CSS, JavaScript, WebAssembly e os demais
  assets da aplicação. O conteúdo de mídia e os pacotes MeshCore não devem ser
  enviados ao GitHub ou a um servidor remoto.
- Para desenvolvimento e validação inicial, os mesmos assets podem ser servidos
  por um servidor HTTP local no terminal ou por um container Docker Compose.
  Essas opções são somente formas de servir arquivos estáticos: não introduzem
  backend, proxy serial ou processamento fora do navegador.
- Cada estação opera de forma independente: uma aba/navegador conectado ao
  Companion transmissor e outra estação conectada ao Companion receptor.
- A permissão de acesso ao transporte deve ser solicitada por ação explícita
  do usuário, com indicação clara do dispositivo selecionado, estado da conexão
  e opção de desconectar/reconectar.

### 29.3.3 Integração MeshCore Companion por Web Serial/USB e Web Bluetooth

A WebApp oferece dois transportes selecionáveis. O caminho USB usa a **Web
Serial API** com uma conexão exposta pelo firmware MeshCore Companion compatível
com o protocolo serial, normalmente a 115200 baud. O caminho sem fio usa a
**Web Bluetooth API** com o firmware MeshCore Companion BLE e o serviço GATT
NUS do Companion. A aplicação não usará `serialport` nem exigirá backend local.

A biblioteca JavaScript `meshcore.js` fornece `WebSerialConnection` e
`WebBleConnection` e será usada como candidata para evitar reimplementar o
enquadramento e os comandos do Companion. A API, a licença, a abertura do
transporte, as notificações, a reconexão e as operações de dados devem ser
verificadas com o firmware e o hardware identificados.

- Os adaptadores Web Serial/USB e Web Bluetooth serão novos e ficarão na camada
  de transporte/adaptação da aplicação web; não devem alterar codec nem wire
  format MM1.
- O canal/grupo privado e a criptografia permanecem sob responsabilidade do
  MeshCore Companion.
- A aplicação deverá usar a operação de dados binários de grupo adequada ao
  firmware e ao canal, após validação. Não transportar pacotes binários MM1
  como mensagens de texto.
- Limites de payload devem considerar o envelope real do Companion/MeshCore,
  inclusive overhead, e não somente o limite de fragmentação MM1.
- No caminho BLE, `CHANNEL_DATA_RECV` usa 9 bytes de cabeçalho e a notificação
  GATT com MTU 176 comporta no máximo 173 bytes. Assim, o pacote MM1 deve ter
  até 164 bytes, equivalente a payload MM1 de 143 bytes. O limite de 144 bytes
  continua válido para USB/radio, mas não deve ser usado quando houver receptor
  BLE.
- Web Bluetooth é um transporte selecionável, sem modificar o codec ou o núcleo
  MM1. A página deve solicitar o dispositivo por ação explícita do usuário, em
  contexto HTTPS, e informar que o firmware USB não anuncia o serviço BLE.

Na PoC de texto e imagem, todas as operações que compartilham a conexão do
Companion devem passar por uma fila única no adaptador. A leitura automática indicada por
`MsgWaiting` não pode concorrer com `getChannels()`, `sendChannelTextMessage()`
ou `sendChannelData()`, pois o protocolo Companion associa as respostas à ordem
dos comandos. A interface deve manter visíveis o transporte/dispositivo
selecionado, o canal selecionado, a estimativa/progresso da imagem e o resultado confirmado
pelo Companion. Pacotes MM1 devem usar dados binários de canal, nunca mensagens
de texto.

O índice de canal usado por texto e por cada fragmento de imagem deve ser
resolvido a partir do valor atual do seletor no momento do envio. A posição da
opção na lista, o nome do canal ou uma referência cacheada não substituem o
`channelIdx` numérico retornado pelo Companion. O adaptador deve normalizar e
validar esse índice antes de chamar a operação correspondente, mantendo o
mesmo canal selecionado como referência nos dois caminhos.

Depois de conectar, a estação receptora deve drenar uma vez a fila já existente
do Companion, além de continuar respondendo a `MsgWaiting`. Assim, fragmentos
recebidos antes da conclusão do handshake não dependem de uma nova notificação
para iniciar a reassemblagem.

Entre fragmentos, o adaptador aguarda a conclusão do comando atual, libera a
fila serial durante o pacing e continua processando `MsgWaiting`. Estados locais
distinguem `queued`, `submitted`, `accepted` e `not-confirmed`; nenhum estado
`delivered` é produzido. A entrega fim a fim e os ACKs permanecem fora desta
etapa.

As notificações `MsgWaiting` devem ser coalescidas enquanto uma drenagem estiver
em andamento. Ao terminar uma drenagem, uma nova solicitação pendente deve ser
atendida antes de considerar a fila vazia, evitando que várias notificações do
mesmo lote criem operações seriais redundantes ou deixem a última mensagem
dependente de outra notificação.

No envio inicial de imagens, o transmissor deve aguardar 2 segundos entre a
confirmação de um pacote MM1 e o início do próximo. A interface deve exibir o
contador de pacotes enviados e uma barra percentual baseada nas confirmações
recebidas do Companion. Esse intervalo é uma política operacional da PoC, não
um campo nem uma alteração do wire format MM1.

### 29.3.4 Compatibilidade de navegadores

A primeira plataforma-alvo será navegador baseado em Chromium, com Chrome/Edge
desktop para Web Serial e Chrome Android para Web Bluetooth, sempre em contexto
seguro HTTPS. Web Serial e Web Bluetooth não são suportados de forma uniforme
entre navegadores e sistemas operacionais.

A WebApp deverá detectar a disponibilidade de `navigator.serial` e
`navigator.bluetooth`, apresentar instruções claras quando o navegador ou a
plataforma não oferecer suporte e permitir selecionar somente transportes
disponíveis. O comportamento no Linux deve ser validado cedo, pois pode
depender da versão/build do Chromium e da configuração de permissões da porta
USB/Bluetooth.

Não declarar compatibilidade ampla antes de testes em sistemas e navegadores
identificados. Firefox e Safari não devem ser anunciados como suportados para
o caminho Web Serial enquanto não houver um adaptador alternativo validado.

## 29.4 Canal privado e material criptográfico

A transmissão deverá utilizar um canal/grupo privado do MeshCore. A criptografia
de enlace e o gerenciamento da chave devem permanecer sob responsabilidade do
MeshCore Companion.

A aplicação não deverá registrar chaves em logs, URLs, relatórios ou artefatos
de diagnóstico. A preferência é selecionar um canal já configurado no
dispositivo. Se a integração exigir fornecer ou manipular a chave pela
aplicação, essa alternativa deverá passar por revisão explícita de segurança,
compatibilidade e comportamento do firmware antes da implementação.

O protocolo MM1 transporta os dados de mídia; ele não deve transportar nem
substituir o material criptográfico do MeshCore.

## 29.5 Restrições e dependências

- A primeira entrega técnica deve ser uma prova de conceito mínima da WebApp
  estática em HTTPS: detectar Web Serial e Web Bluetooth, solicitar a seleção
  do transporte e do Companion, conectar, ler informações básicas, selecionar
  um canal e demonstrar envio/recepção de uma mensagem de texto comum
  compatível com o firmware. Essa mensagem valida somente a comunicação do
  Companion; não transporta bytes MM1 nem substitui a validação do transporte
  binário. Não começar pela interface completa de imagens.
- A execução do codec e do protocolo Python existentes no navegador via
  Pyodide/WebAssembly foi integrada de forma incremental sem modificar seus
  arquivos, APIs ou testes. A interface já prepara, estima e reassembla o
  caminho legado de imagens MM1; a validação com hardware físico e a entrega
  sem perdas continuam pendentes.
- A escolha de meshcore.js, Pyodide e bundler deverá ser confirmada por
  protótipo, documentação upstream, compatibilidade, licença e tamanho/carga
  inicial. Não assumir que uma biblioteca oferece operações que ainda não
  foram verificadas.
- A aplicação depende da validação do canal privado, das operações Companion
  necessárias e dos limites reais de payload/serialização MeshCore. A
  implementação browser-only não substitui ensaios com duas placas físicas.
- Preservar integralmente o codec existente e o wire format MM1 v1. A WebApp
  deve consumir o pipeline implementado; não criar um codec paralelo.
- RGB332, grayscale e AVIF estão implementados no pipeline local, com limite
  atual de 256 x 256. A interface deve refletir esse limite comum.
- A integração FEC/Reed-Solomon existe no pipeline local como extensão opt-in,
  mas não deve ser habilitada por padrão sem decisão específica. ACK/NACK,
  retransmissão de aplicação e transmissão progressiva continuam indisponíveis.
- Não customizar inicialmente firmware MeshCore nem o aplicativo oficial. O
  firmware Companion adequado ao transporte deve ser identificado: USB para
  Web Serial ou BLE para Web Bluetooth. A conexão BLE e o texto serão validados
  antes de declarar compatibilidade do envio binário de imagens; o MTU efetivo
  do GATT e os limites de escrita precisam ser medidos em hardware real.
- Tiling acima dos limites atuais dos codecs e refinamento progressivo ficam
  fora do escopo inicial.

# 30. Issue #24 — comparacao CRC-only, CRC+RS e RS-only

Esta etapa especifica um executor reproduzivel de laboratorio para comparar:

- CRC-only no caminho legado;
- CRC+Reed-Solomon na extensao FEC opt-in existente;
- RS-only em harness isolado, sem `Packet` MM1 e sem CRC.

O RS-only nao altera o formato MM1 v1 e nao e uma alternativa recomendada para
transmissao real. O ambiente de execucao e memoria/simulacao local; nenhum
resultado desta etapa representa airtime, alcance, perda ou latencia de radio.

O perfil controlado inicial usa grayscale packed com 16 niveis, payload de 64
bytes, modo legado, simbolos RS de um byte, sem interleaving, `ZERO_PAD` e
`PAD_TO_K`. As configuracoes RS sao RS(32,28), RS(32,24) e RS(32,20).

O executor deve gerar tres fixtures deterministicas (`TEST-01`, `TEST-02` e
`TEST-03`) em `32x32`, `64x64` e `128x128`, aplicar seeds fixas e registrar
resultados por execucao. Cada celula deve preservar bytes codificados, reparos,
headers, CRC, bytes totais, mensagens, simbolos, blocos, reconstrucao,
igualdade byte a byte, diferencas de pixels, PSNR e tempos locais.

Cada fragmento MM1 e uma mensagem. No RS-only, cada frame FEC e uma unidade
experimental identificada separadamente. O resultado deve distinguir mensagens
enviadas, entregues, validadas, rejeitadas pelo CRC e suficientes para a
primeira conclusao valida.

O conjunto completo possui 9.450 execucoes: tres fixtures, tres resolucoes,
uma configuracao CRC-only, tres CRC+RS, tres RS-only, quinze cenarios de
falha e dez repeticoes. Filtros para smoke tests e retomada sao permitidos,
mas nao reduzem silenciosamente a matriz.

## 29.6 Critérios de conclusão

### 29.6.1 PoC inicial de transporte e texto

O primeiro aceite será demonstrado quando uma WebApp estática publicada em
HTTPS, sem instalação ou servidor na máquina do usuário, puder detectar o
suporte do navegador, conectar por Web Serial/USB ou Web Bluetooth/BLE ao
MeshCore Companion correspondente, selecionar/usar um canal e enviar uma
mensagem de texto comum que seja recebida por uma segunda estação MeshCore no
mesmo canal. O teste deve registrar navegador, sistema operacional, firmware,
placa, transporte, biblioteca e resultado. Nenhum resultado desta
PoC deve ser apresentado como validação do codec, do MM1, do FEC ou do
transporte binário.

### 29.6.2 Objetivo completo de imagens

O objetivo completo será demonstrado quando duas instâncias independentes,
publicadas pela mesma WebApp e conectadas por Web Serial/USB ou Web Bluetooth/BLE
a duas Heltec V3 com firmware MeshCore Companion correspondente, puderem
transmitir uma imagem MM1 por um canal privado e a estação RX reconstruir e exibir
a imagem na interface web. O ensaio
deverá registrar configuração, quantidade de mensagens, bytes, tempos, falhas e
limitações observadas, separando claramente medições de rádio real de
estimativas e testes locais.

---

# 30. AVIF Tiled v3 — Issues #83 e #84

AVIF Tiled v3 é uma extensão opt-in do descritor e do payload MM1 v1. Não
altera o cabeçalho v1, o CRC, o tiled/RLE v2, o AVIF monolítico, Grayscale ou
RGB332. Cada tile espacial é um arquivo AVIF completo; o protocolo fragmenta
bytes codificados e o cliente decodifica somente após a cobertura exata.

O descritor v3 possui corpo big-endian de 24 bytes, `codec=0x03`,
`compression_id=NONE`, parâmetros AVIF de quatro bytes e `encoded_length`
igual à soma exata dos bytes AVIF de todos os tiles. O registro `TL` v3 possui
cabeçalho fixo de 20 bytes, offsets u32 e `tile_encoded_length` u32. As flags
v3 são `0x07` para pacote único, `0x05` para o primeiro, `0x00` para
intermediário e `0x02` para o último; essa regra não se aplica a v1/v2.

O limite lógico é 256x256, com no máximo 16.384 tiles e tiles nominais de até
128x128. O perfil aceita payload MM1 de 64..144 bytes, até 8.192 partes por
tile, 262.144 bytes por tile, 2 MiB codificados por imagem, 4 MiB por sessão,
quatro sessões e 16 MiB globais. Antes do descritor, a fila é limitada a 64 KiB
e 1.024 registros. A chave de sessão é
`transport_context + sender_context + image_id`; sem identidade do remetente,
colisões são rejeitadas e identificadores expirados ficam em quarentena.

O contrato normativo, parâmetros de subsampling, versões testadas, vetores,
CRCs e compatibilidade estão em
[`docs/avif-tiled-v3.md`](../docs/avif-tiled-v3.md).
