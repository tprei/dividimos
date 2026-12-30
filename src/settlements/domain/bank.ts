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
  /** A phone with the bank's app opens the app; any other opens the page. */
  url: string;
}

/** Most customers first (Central Bank ranking, 3rd quarter of 2026), then the two large cooperatives. */
export const BANKS: readonly Bank[] = [
  { id: "caixa", name: "Caixa", url: "https://login.openbanking.caixa.gov.br/" },
  { id: "nubank", name: "Nubank", url: "https://nubank.com.br/payment/" },
  { id: "bradesco", name: "Bradesco", url: "https://banco.bradesco/deeplink/" },
  { id: "itau", name: "Itaú", url: "https://www.itau.com.br/mobilepf/" },
  { id: "bb", name: "Banco do Brasil", url: "https://www49.bb.com.br/pagar-receber/" },
  { id: "mercadopago", name: "Mercado Pago", url: "https://www.mercadopago.com.br/m/" },
  { id: "santander", name: "Santander", url: "https://openbanking.api.santander.com.br/open-finance-inbound-pf" },
  { id: "picpay", name: "PicPay", url: "https://app.picpay.com/" },
  { id: "inter", name: "Inter", url: "https://auth-openfinance.bancointer.com.br/pf/openFinance/" },
  { id: "c6", name: "C6 Bank", url: "https://c6bank.onelink.me/fSbV/" },
  { id: "pagbank", name: "PagBank", url: "https://pagbank.com.br/conta-digital/app" },
  { id: "pay99", name: "99Pay", url: "https://99wallet.didiglobal.com/dlp9/Npqbzm" },
  { id: "neon", name: "Neon", url: "https://app.neon.com.br/WOEN/" },
  { id: "btg", name: "BTG", url: "https://banking.btgpactual.com/banking/deeplink/" },
  { id: "infinitepay", name: "InfinitePay", url: "https://app.infinitepay.io/login-app" },
  { id: "sicredi", name: "Sicredi", url: "https://www.sicredi.com.br/site/deeplink/mobi/" },
  { id: "sicoob", name: "Sicoob", url: "https://app.sicoob.com.br/url/" },
];
