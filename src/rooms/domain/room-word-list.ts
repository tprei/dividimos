// Words a table can say once and everyone writes the same way, all five letters long.
// room-words.test.ts holds the rules for a new one.

export const MASCULINE_NOUNS = words(`
  agogô aipim apito arroz astro avião bacon bagre balão balde bambu banjo barco bauru bingo bisão
  bonde cacau cacto capuz caqui chalé chope coala cofre coral corvo cupim curau dendê disco drone
  emoji farol fogão forró frevo fusca ganso ganzá garfo gnomo golfe grilo guará jambo jegue jongo
  lápis laser leque limão lince lírio livro mamão marte milho motor museu musgo nacho nariz navio opala
  palco panda papel pavão pedal peixe pente piano pirão polvo pombo prato pudim quati quibe
  radar rádio rojão sagui surfe sushi susto tango terno tigre toldo touro trigo trono truco vapor
  verão vilão vinho vinil
`);

export const FEMININE_NOUNS = words(`
  amora arara areia barba bolsa brisa cabra caixa canja carpa chita chuva couve cuíca cutia dança
  ducha farra fatia feira festa folia gaita garça ginga grama gruta lagoa lebre lesma lhama lousa
  manga moela morsa nuvem pinha pista pizza pluma praia pulga rampa régua renda tiara torre treta
  trufa trupe turma valsa vespa viola zebra
`);

/** Masculine and feminine, or one form for both. */
export const ADJECTIVES = words(`
  alado/alada audaz azedo/azeda bravo/brava brega calmo/calma curto/curta dócil doido/doida
  duplo/dupla épico/épica extra feliz feroz forte frito/frita fugaz irado/irada jovem legal
  lento/lenta lilás lindo/linda lunar macio/macia meigo/meiga mirim miúdo/miúda ninja nobre
  óbvio/óbvia pleno/plena polar retrô rouco/rouca ruivo/ruiva sábio/sábia sagaz sério/séria
  solto/solta sonso/sonsa super sutil tenso/tensa torto/torta tosco/tosca turbo ultra único/única
  veloz verde viral vivaz vocal voraz zonzo/zonza
`).map((forms) => {
  const [masculine = forms, feminine = masculine] = forms.split("/");
  return { masculine, feminine };
});

function words(list: string): readonly string[] {
  return list.trim().split(/\s+/);
}
