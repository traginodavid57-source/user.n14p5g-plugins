# Categorias de DMs

Crie categorias para organizar conversas diretas. Toque e segure uma conversa
para movê-la para uma categoria; toque no cabeçalho para recolher ou expandir
seus membros. Nome, cor e estado recolhido ficam salvos no armazenamento do
plugin.

## Compatibilidade

O plugin acrescenta as opções de categoria ao menu nativo de toque longo das
DMs e reorganiza os itens com um hook de JSX no `FlashList`. A integração usa
identificadores internos do app e reconhece canais privados do Discord (tipos
`1` e `3` com campos de canal), então é experimental e pode exigir ajustes após
atualizações do Valenced. O plugin não altera nem exclui conversas.
