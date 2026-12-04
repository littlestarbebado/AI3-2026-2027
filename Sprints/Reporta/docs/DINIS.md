# Dinis — MongoDB e API

Ficheiros: servidor.js, modelos.js, geo.js, package.json/lock, configuração, contrato, testes.

## Como defender
“O contrato mantém-se igual. As coleções guardam ocorrências, fotografias, chaves e o contador de versões. A resposta pública é construída com uma lista explícita de campos; não inclui os cidadãos nem os detalhes internos do MongoDB.”

## Concorrência
Antes, procurar e escrever sem await não intercalava pedidos. Com MongoDB há await, portanto dois pedidos poderiam ler «não existe» e criar duas ocorrências.

Usamos uma fila global de promessas para procurar → decidir → escrever → guardar a resposta idempotente. A fila global é uma escolha conservadora: também impede que a versão 12 fique visível antes de a escrita da versão 11 terminar. O pull é serializado com as escritas para ter um snapshot coerente. A cauda recupera de rejeições; um pedido inválido não bloqueia os seguintes.

A versão é um findOneAndUpdate com $inc e upsert no Contador. Podem existir intervalos na sequência (tentativas de reforço sem alteração); não há versões de ocorrências repetidas nem retrocessos.

O reforço faz updateOne condicional: cidadão ausente e estado não resolvido, $inc comunicacoes, $addToSet cidadão. modifiedCount decide se houve reforço. Mesmo cidadão repetido não sobe o contador.

## Idempotência
Índice único cidadao+chave; TTL 24 horas. A chave é guardada após sucesso, com status, Location e snapshot da resposta. O replay devolve esse snapshot, não o contador atual. Incluímos método/rota no pedido comparado para não confundir uma chave usada noutro endpoint.

TTL é limpeza eventual. A aplicação também verifica a idade antes de reproduzir uma chave. MongoDB conserva o replay após reinício normal. Duplicado 11000 é tratado como repetição.

## Limites a explicar
A fila é local a um processo Node. Não garante exclusão entre vários servidores. Não há transação entre as coleções ocorrência/foto/chave: uma queda no meio dessas escritas pode deixar um resultado parcial ou impedir replay exato. Não prometer garantias que não foram implementadas.

ADMIN_TOKEN está só em .env; o preparador não o imprime. Apenas express e mongoose são dependências diretas. A função de semelhança é pura: a lista de candidatas é recebida num argumento, depois de lida da BD.
