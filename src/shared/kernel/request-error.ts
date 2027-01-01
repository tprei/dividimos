export const REQUEST_ERROR_CODES = [
  "unauthenticated",
  "session_revoked",
  "account_deleted",
  "not_a_member",
  "group_not_found",
  "invalid_payload",
  "share_total_mismatch",
  "payer_total_mismatch",
  "itemized_total_mismatch",
  "guest_cannot_pay",
  "duplicate_participant",
  "too_many_items",
  "too_many_participants",
  "creator_not_participant",
  "expense_not_found",
  "expense_deleted",
  "expense_not_deleted",
  "stale_version",
  "not_expense_party",
  "invalid_argument",
  "invalid_operation",
  "duplicate_receipt",
  "settlement_not_found",
  "settlement_voided",
  "not_party",
  "counterparty_not_member",
  "former_member_balance",
  "amount_exceeds_debt",
  "invalid_name",
  "user_not_found",
  "already_member",
  "not_invited",
  "group_has_history",
  "cannot_leave_dm",
  "outstanding_balance",
  "not_creator",
  "member_excluded",
  "invalid_link",
  "handle_taken",
  "invalid_handle",
  "guest_not_found",
  "guest_already_claimed",
  "invalid_token",
  "already_claimed",
  "room_closed",
  "room_incomplete",
  "item_unavailable",
  "room_cancelled",
  "room_host_required",
  "room_not_found",
  "room_key_replaced",
  "room_number_not_found",
  "room_number_taken",
  "room_number_rate_limited",
  "dm_room_pair_only",
  "already_participant",
  "not_owner",
  "charge_not_found",
  "charge_already_received",
  "charge_cancelled",
  "no_debt",
  "nudge_cooldown",
  "invalid_notification_preferences",
  "message_not_found",
  "report_not_found",
  "report_delivery_failed",
  "report_rate_limited",
  "report_rate_limit_unavailable",
  "block_rate_limited",
  "departure_rate_limited",
  "decline_rate_limited",
  "group_rate_limited",
  "invite_rate_limited",
  "invite_limit",
  "dm_rate_limited",
  "dm_closed",
  "message_rate_limited",
  "charge_rate_limited",
  "no_account_keys",
  "keyring_required",
  "account_locked",
  "recipient_has_no_keys",
  "incomplete_wraps",
  "group_locked",
  "identity_changed",
  "stale_epoch",
  "epoch_rotation_required",
  "stale_account_key",
  "unsupported_schema",
  "participant_not_member",
  "fact_rejected",
  "group_created_expense_failed",
  "guest_claimed",
  "guest_receipt_unresolved",
  "guest_not_receivable",
  "guest_would_be_owed",
  "refund_changed",
  "guest_balance_unconfirmed",
  "request_obsolete",
  "request_not_found",
  "device_not_found",
  "device_disconnect_pending",
  "backup_not_found",
  "keys_rate_limited",
  "epoch_limit",
  "too_many_devices",
  "too_many_backups",
  "device_approval_rate_limited",
  "pix_rate_limited",
  "pix_changed",
  "invalid_wire",
  "write_unconfirmed",
  "session_unavailable",
  "network",
  "unknown",
] as const;

export type RequestErrorCode = (typeof REQUEST_ERROR_CODES)[number];

const MESSAGES: Record<RequestErrorCode, string> = {
  unauthenticated: "Sua sessão expirou. É preciso entrar de novo.",
  session_revoked: "Sua sessão foi revogada nesse aparelho. É preciso entrar de novo.",
  account_deleted: "Sua conta do Dividimos foi excluída. Falta encerrar o acesso.",
  not_a_member: "Você não faz parte desse grupo.",
  group_not_found: "Esse grupo não existe mais.",
  invalid_payload: "Alguns dados dessa conta estão inválidos.",
  share_total_mismatch: "A soma das partes não bate com o total da conta.",
  payer_total_mismatch: "A soma dos valores pagos não bate com o total da conta.",
  itemized_total_mismatch: "A soma dos itens não bate com o total da conta.",
  guest_cannot_pay: "Só quem tem conta no Dividimos pode ser escolhido como pagador.",
  duplicate_participant: "Tem gente repetida nessa conta.",
  too_many_items: "Essa conta tem itens demais.",
  too_many_participants: "Essa conta tem participantes demais.",
  creator_not_participant: "Quem criou a conta precisa estar nela.",
  expense_not_found: "Não achamos essa conta.",
  expense_deleted: "Essa conta foi apagada.",
  expense_not_deleted: "Essa conta não está apagada.",
  stale_version: "Essa conta mudou durante a edição. É preciso recarregar antes de salvar.",
  not_expense_party: "Você não participa dessa conta.",
  invalid_argument: "Alguns dados estão inválidos.",
  invalid_operation: "Essa ação não é permitida.",
  duplicate_receipt: "Essa nota já foi registrada por você.",
  settlement_not_found: "Não achamos esse pagamento.",
  settlement_voided: "Esse pagamento foi desfeito.",
  not_party: "Você não faz parte desse pagamento.",
  counterparty_not_member: "A outra pessoa não está no grupo.",
  former_member_balance:
    "Essa mudança mexe no saldo de quem saiu do grupo. Se a pessoa ainda tem conta no Dividimos, convide de volta para acertar antes.",
  amount_exceeds_debt: "Esse valor é maior que a dívida.",
  invalid_name: "O nome precisa ter de 1 a 80 caracteres.",
  user_not_found: "Não achamos esse usuário.",
  already_member: "Essa pessoa já está no grupo.",
  not_invited: "Essa pessoa não tem convite pendente.",
  group_has_history: "Esse grupo já tem contas ou pagamentos e não pode ser apagado.",
  cannot_leave_dm: "Não dá para sair de uma conversa direta.",
  outstanding_balance: "Ainda tem saldo pendente nesse grupo. Acertem as contas antes.",
  not_creator: "Só quem criou o grupo pode fazer isso.",
  member_excluded: "Não foi possível incluir essa pessoa nessa interação.",
  invalid_link: "Esse convite não é mais válido.",
  handle_taken: "Esse @ já está em uso.",
  invalid_handle: "O @ deve ter de 3 a 30 caracteres: letras minúsculas, números ou _.",
  guest_not_found: "Não achamos esse convidado.",
  guest_already_claimed: "Esse convidado já foi vinculado a alguém.",
  invalid_token: "Esse link não é mais válido.",
  already_claimed: "Esse convidado já foi vinculado.",
  room_closed: "A escolha de itens já foi encerrada.",
  room_incomplete: "Ainda há itens sem dividir.",
  item_unavailable: "Essa quantidade não está mais disponível.",
  room_cancelled: "Essa sala foi cancelada.",
  room_host_required: "Só quem criou a sala pode fazer isso.",
  room_not_found: "Não achamos essa sala.",
  room_key_replaced: "Essa sala não abre com as chaves que estão neste aparelho.",
  room_number_not_found: "Número errado ou vencido. Peça um novo.",
  room_number_rate_limited: "Muitas tentativas. Espere um minuto e tente de novo.",
  room_number_taken: "Não deu pra gerar um número agora. Tente de novo.",
  dm_room_pair_only: "Essa sala é só de vocês dois.",
  already_participant: "Você já participa dessa conta.",
  not_owner: "Essa cobrança não é sua.",
  charge_not_found: "Não achamos essa cobrança.",
  charge_already_received: "Essa cobrança já foi recebida.",
  charge_cancelled: "Essa cobrança foi cancelada.",
  no_debt: "Essa pessoa não te deve nada.",
  nudge_cooldown: "Você já lembrou essa pessoa hoje.",
  invalid_notification_preferences: "Não deu para salvar suas preferências de notificação.",
  message_not_found: "Essa mensagem não está mais disponível.",
  report_not_found: "Essa denúncia não está mais disponível.",
  report_delivery_failed: "A denúncia foi salva, mas ainda não chegou à equipe. Tente enviar de novo.",
  report_rate_limited: "Você enviou muitas denúncias. Espere um minuto e tente de novo.",
  report_rate_limit_unavailable: "Não deu para verificar o limite de denúncias. Tente de novo em instantes.",
  block_rate_limited: "Você bloqueou muita gente em pouco tempo. Espere um pouco e tente de novo.",
  departure_rate_limited: "Você saiu ou removeu pessoas de muitos grupos hoje. Tente mais tarde.",
  decline_rate_limited: "Você recusou muitos convites hoje. Tente de novo amanhã.",
  group_rate_limited: "Você criou muitos grupos em pouco tempo. Espere um pouco e tente de novo.",
  invite_rate_limited: "Você enviou muitos convites em pouco tempo. Espere um pouco e tente de novo.",
  invite_limit: "Você já tem convites pendentes demais pra essa pessoa. Espere ela responder.",
  dm_rate_limited: "Você iniciou muitas conversas em pouco tempo. Espere um pouco e tente de novo.",
  dm_closed: "O convite dessa conversa foi recusado. O histórico é somente para leitura.",
  message_rate_limited: "Calma! Muitas mensagens seguidas. Espere um instante e tente de novo.",
  charge_rate_limited: "Você gerou muitas cobranças em pouco tempo. Espere um pouco e tente de novo.",
  no_account_keys: "Sua conta ainda não tem chaves registradas.",
  keyring_required: "Faltam as chaves do grupo para continuar.",
  account_locked: "Libere suas contas neste aparelho para continuar.",
  recipient_has_no_keys: "Alguém no grupo ainda não gerou as chaves.",
  incomplete_wraps: "Faltam chaves de algum participante do grupo.",
  group_locked: "As chaves deste grupo ainda não chegaram.",
  identity_changed: "Alguém do grupo está com chaves novas na conta. Atualize e tente de novo.",
  stale_epoch: "As chaves do grupo mudaram enquanto isso. Atualize e tente de novo.",
  epoch_rotation_required: "Esse grupo está girando as chaves agora. Espere um instante e tente de novo.",
  stale_account_key: "Suas chaves de conta mudaram em outro aparelho. Atualize e tente de novo.",
  unsupported_schema: "Atualize o app para registrar essa conta.",
  participant_not_member: "Tem gente nessa conta que não está mais no grupo.",
  fact_rejected: "Essa ação conflitou com outra mudança do grupo e não valerá. Atualize e refaça.",
  group_created_expense_failed: "O grupo foi criado. Tente salvar a conta de novo.",
  guest_claimed: "Esse convidado já foi vinculado a alguém do grupo.",
  guest_receipt_unresolved:
    "Um recebimento anterior deste convidado ainda não foi confirmado. Registre o mesmo valor para concluí-lo.",
  guest_not_receivable: "Este convidado não tem valor a receber agora.",
  guest_would_be_owed:
    "Um convidado já pagou mais do que ficaria devendo com essa mudança. Desfaça o pagamento dele antes.",
  refund_changed: "As contas mudaram agora. Confira de novo.",
  guest_balance_unconfirmed: "Não conseguimos confirmar o saldo deste convidado agora. Tente de novo em instantes.",
  request_obsolete: "Esse pedido de chaves não é mais válido.",
  request_not_found: "Não achamos esse pedido.",
  device_not_found: "Não achamos esse aparelho.",
  device_disconnect_pending:
    "Ainda não deu para confirmar a desconexão de outro aparelho. Tente desconectar ele de novo primeiro.",
  backup_not_found: "Não achamos esse backup.",
  keys_rate_limited: "Você fez muitas operações de chaves em pouco tempo. Espere um pouco e tente de novo.",
  epoch_limit: "Esse grupo trocou de chave muitas vezes e chegou ao limite.",
  too_many_devices: "Você tem aparelhos ativos demais. Revogue um antes de registrar outro.",
  too_many_backups: "Você tem backups de chaves demais. Apague um antes de criar outro.",
  device_approval_rate_limited:
    "Você pediu muitas aprovações de aparelho em pouco tempo. Espere um pouco e tente de novo.",
  pix_rate_limited: "Você consultou muitas chaves Pix em pouco tempo. Espere um pouco e tente de novo.",
  pix_changed: "Sua chave Pix mudou em outro aparelho. Confira no seu perfil.",
  invalid_wire: "Não deu para ler a resposta do servidor.",
  write_unconfirmed: "Não sabemos se a ação foi salva. Tente de novo para confirmar.",
  session_unavailable: "Não conseguimos confirmar sua sessão agora. Tente de novo em instantes.",
  network: "Não deu para falar com o servidor. Tente de novo.",
  unknown: "Algo deu errado. Você pode tentar de novo.",
};

const OFFLINE_MESSAGE = "Sem conexão. Você pode tentar de novo quando a internet voltar.";

function messageForCode(code: RequestErrorCode): string {
  if (code === "network" && navigator.onLine === false) return OFFLINE_MESSAGE;
  return MESSAGES[code];
}

export interface RequestErrorOptions {
  message?: string;
  cause?: unknown;
  abandoned?: boolean;
}

export class RequestError extends Error {
  readonly code: RequestErrorCode;
  override readonly cause?: unknown;
  readonly abandoned: boolean;

  constructor(code: RequestErrorCode, options: RequestErrorOptions = {}) {
    super(options.message ?? messageForCode(code));
    this.name = "RequestError";
    this.code = code;
    this.cause = options.cause;
    this.abandoned = options.abandoned ?? false;
  }
}

export function isAbandonedRequest(error: unknown): boolean {
  return error instanceof RequestError && error.abandoned;
}

const SESSION_ENDINGS: ReadonlySet<RequestErrorCode> = new Set([
  "unauthenticated",
  "session_revoked",
  "account_deleted",
]);

export function logSyncFailure(context: string, error: unknown): void {
  if (isAbandonedRequest(error)) return;
  if (error instanceof RequestError && SESSION_ENDINGS.has(error.code)) return;
  console.error(context, error);
}

export function codeFromMessage(message: string): RequestErrorCode {
  if (!/^[a-z_]+$/.test(message)) return "unknown";
  return Object.hasOwn(MESSAGES, message) ? (message as RequestErrorCode) : "unknown";
}

export function requestErrorMessage(error: unknown): string {
  if (error instanceof RequestError) {
    return messageForCode(error.code);
  }
  return MESSAGES.unknown;
}

export function isUnknownOutcome(error: unknown): boolean {
  if (!(error instanceof RequestError)) return true;
  if (error.code === "group_created_expense_failed") return isUnknownOutcome(error.cause);
  return (
    error.code === "network" ||
    error.code === "unknown" ||
    error.code === "invalid_wire" ||
    error.code === "write_unconfirmed"
  );
}
