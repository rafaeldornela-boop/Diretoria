export function formatMoney(amount: number, compact = true): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (compact) {
    if (abs >= 1_000_000) {
      return `${sign}R$ ${(abs / 1_000_000).toFixed(2).replace('.', ',')}M`;
    }
    if (abs >= 1_000) {
      return `${sign}R$ ${Math.round(abs / 1_000)} mil`;
    }
  }
  return `${sign}R$ ${Math.round(abs).toLocaleString('pt-BR')}`;
}

export function formatMoneyShort(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sign}R$ ${(abs / 1_000_000).toFixed(1).replace('.', ',')}M`;
  }
  if (abs >= 1_000) {
    return `${sign}R$ ${Math.round(abs / 1_000)}k`;
  }
  return `${sign}R$ ${Math.round(abs)}`;
}
