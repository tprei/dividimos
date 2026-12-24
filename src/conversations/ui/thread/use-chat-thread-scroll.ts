"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/groups/domain/message";

interface ChatThreadScrollOptions {
  itemCount: number;
  messages: ChatMessage[];
  acknowledgeThroughId?: string | null;
  onRenderedThrough?: (messageId: string) => void;
}

export function useChatThreadScroll({
  itemCount,
  messages,
  acknowledgeThroughId,
  onRenderedThrough,
}: ChatThreadScrollOptions) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const prevItemCount = useRef(itemCount);

  const scrollToBottom = useCallback(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, []);

  useEffect(() => {
    if (itemCount > prevItemCount.current && isAtBottom) {
      scrollToBottom();
    }
    prevItemCount.current = itemCount;
  }, [itemCount, isAtBottom, scrollToBottom]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView();
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (isAtBottom) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [isAtBottom, itemCount]);

  useEffect(() => {
    // Reporting after render, and only at the bottom, is what makes
    // acknowledgement honest: a boundary the user never had on screen must not
    // count as read.
    if (!isAtBottom || !acknowledgeThroughId || !onRenderedThrough) return;
    if (!messages.some((message) => message.id === acknowledgeThroughId)) return;
    onRenderedThrough(acknowledgeThroughId);
  }, [acknowledgeThroughId, isAtBottom, messages, onRenderedThrough]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setIsAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 100);
  }, []);

  return { scrollRef, bottomRef, handleScroll };
}
