export type BankId =
  | "caixa"
  | "nubank"
  | "bradesco"
  | "itau"
  | "bb"
  | "mercadopago"
  | "santander"
  | "picpay"
  | "inter"
  | "c6"
  | "pagbank"
  | "pay99"
  | "neon"
  | "btg"
  | "infinitepay"
  | "sicredi"
  | "sicoob";

export interface Bank {
  id: BankId;
  name: string;
  /** Up to three letters for the bank's tile, different for every bank. */
  mark: string;
  /** A phone with the bank's app opens the app; any other opens the page. */
  url: string;
}

/** Most customers first (Central Bank ranking, 3rd quarter of 2026), then the two large cooperatives. */
export const BANKS: readonly Bank[] = [
  { id: "caixa", name: "Caixa", mark: "C", url: "https://login.openbanking.caixa.gov.br/" },
  { id: "nubank", name: "Nubank", mark: "N", url: "https://nubank.com.br/payment/" },
  { id: "bradesco", name: "Bradesco", mark: "B", url: "https://banco.bradesco/deeplink/" },
  { id: "itau", name: "Itaú", mark: "It", url: "https://www.itau.com.br/mobilepf/" },
  { id: "bb", name: "Banco do Brasil", mark: "BB", url: "https://www49.bb.com.br/pagar-receber/" },
  { id: "mercadopago", name: "Mercado Pago", mark: "MP", url: "https://www.mercadopago.com.br/m/" },
  { id: "santander", name: "Santander", mark: "S", url: "https://openbanking.api.santander.com.br/open-finance-inbound-pf" },
  { id: "picpay", name: "PicPay", mark: "PP", url: "https://app.picpay.com/" },
  { id: "inter", name: "Inter", mark: "In", url: "https://inter.co/" },
  { id: "c6", name: "C6 Bank", mark: "C6", url: "https://c6bank.onelink.me/fSbV/" },
  { id: "pagbank", name: "PagBank", mark: "PB", url: "https://pagbank.com.br/conta-digital/app" },
  { id: "pay99", name: "99Pay", mark: "99", url: "https://99wallet.didiglobal.com/dlp9/Npqbzm" },
  { id: "neon", name: "Neon", mark: "Ne", url: "https://app.neon.com.br/WOEN/" },
  { id: "btg", name: "BTG", mark: "BTG", url: "https://banking.btgpactual.com/banking/deeplink/" },
  { id: "infinitepay", name: "InfinitePay", mark: "IP", url: "https://app.infinitepay.io/login-app" },
  { id: "sicredi", name: "Sicredi", mark: "Si", url: "https://www.sicredi.com.br/site/deeplink/mobi/" },
  { id: "sicoob", name: "Sicoob", mark: "Sb", url: "https://app.sicoob.com.br/url/" },
];
