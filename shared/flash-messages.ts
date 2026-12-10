type FlashMessageDates = {
  expiresAt: string | null;
  createdAt: Date | string | null;
};

export function filterAndSortFlashMessages<T extends FlashMessageDates>(
  messages: T[],
  activeOnly: boolean,
  today: string,
): T[] {
  return messages
    .filter(message => !activeOnly || !message.expiresAt || message.expiresAt >= today)
    .sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
}
