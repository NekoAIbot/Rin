import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { toast } from 'sonner';

export interface Conversation {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  role: string;
  content: string;
  emotion: string | null;
  created_at: string;
}

export function useConversations() {
  const { user } = useAuth();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [currentConversation, setCurrentConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const selectedConversation = useRef<string | null>(null);
  const messageFetch = useRef(0);

  // Fetch all conversations for the user
  const fetchConversations = useCallback(async () => {
    if (!user) return;
    
    try {
      const { data, error } = await supabase
        .from('conversations')
        .select('*')
        .order('updated_at', { ascending: false });

      if (error) throw error;
      setConversations(data || []);
    } catch (error) {
      console.error('Error fetching conversations:', error);
    }
  }, [user]);

  // Fetch messages for a conversation
  const fetchMessages = useCallback(async (conversationId: string) => {
    if (!user) return;
    
    const fetchId = ++messageFetch.current;
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: true });

      if (error) throw error;
      if (fetchId === messageFetch.current && selectedConversation.current === conversationId) {
        setMessages(data || []);
      }
    } catch (error) {
      console.error('Error fetching messages:', error);
    } finally {
      if (fetchId === messageFetch.current) setIsLoading(false);
    }
  }, [user]);

  // Create a new conversation
  const createConversation = useCallback(async (title?: string, signal?: AbortSignal) => {
    if (!user || signal?.aborted) return null;
    
    try {
      const { data, error } = await supabase
        .from('conversations')
        .insert({
          user_id: user.id,
          title: title || 'New Conversation'
        })
        .select()
        .single();

      if (error) throw error;
      
      if (signal?.aborted) return null;
      setConversations(prev => [data, ...prev]);
      selectedConversation.current = data.id;
      ++messageFetch.current;
      setCurrentConversation(data);
      setMessages([]);
      setIsLoading(false);
      return data;
    } catch (error) {
      console.error('Error creating conversation:', error);
      toast.error('Failed to create conversation');
      return null;
    }
  }, [user]);

  // Select a conversation
  const selectConversation = useCallback(async (conversation: Conversation) => {
    selectedConversation.current = conversation.id;
    setCurrentConversation(conversation);
    setMessages([]);
    await fetchMessages(conversation.id);
  }, [fetchMessages]);

  // Add a message to the current conversation
  const addMessage = useCallback(async (
    role: 'user' | 'assistant',
    content: string,
    emotion?: string
  ) => {
    if (!user || !currentConversation) return null;
    
    try {
      const { data, error } = await supabase
        .from('messages')
        .insert({
          user_id: user.id,
          conversation_id: currentConversation.id,
          role,
          content,
          emotion
        })
        .select()
        .single();

      if (error) throw error;
      
      setMessages(prev => [...prev, data]);
      
      // Update conversation's updated_at
      await supabase
        .from('conversations')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', currentConversation.id);
      
      // Update title if first user message
      if (role === 'user' && messages.length === 0) {
        const title = content.slice(0, 50) + (content.length > 50 ? '...' : '');
        await supabase
          .from('conversations')
          .update({ title })
          .eq('id', currentConversation.id);
        
        setCurrentConversation(prev => prev ? { ...prev, title } : null);
        setConversations(prev => 
          prev.map(c => c.id === currentConversation.id ? { ...c, title } : c)
        );
      }
      
      return data;
    } catch (error) {
      console.error('Error adding message:', error);
      return null;
    }
  }, [user, currentConversation, messages.length]);

  // Save the caption and answer together. Raw image bytes never enter chat history.
  const addImageExchange = useCallback(async (
    conversationId: string, caption: string, answer: string, signal: AbortSignal,
  ) => {
    if (!user || signal.aborted || selectedConversation.current !== conversationId) return false;
    const now = Date.now();
    const { data, error } = await supabase.from('messages').insert([
      { user_id: user.id, conversation_id: conversationId, role: 'user',
        content: caption ? `[Image attached] ${caption}` : '[Image attached]',
        created_at: new Date(now).toISOString() },
      { user_id: user.id, conversation_id: conversationId, role: 'assistant',
        content: answer, created_at: new Date(now + 1).toISOString() },
    ]).select().abortSignal(signal);
    if (error || data?.length !== 2) return false;
    if (!signal.aborted && selectedConversation.current === conversationId) {
      setMessages(prev => {
        const known = new Set(prev.map(message => message.id));
        return [...prev, ...data.filter(message => !known.has(message.id))];
      });
    }
    return true;
  }, [user]);

  // Delete a conversation
  const deleteConversation = useCallback(async (conversationId: string) => {
    if (!user) return;
    
    try {
      const { error } = await supabase
        .from('conversations')
        .delete()
        .eq('id', conversationId);

      if (error) throw error;
      
      setConversations(prev => prev.filter(c => c.id !== conversationId));
      
      if (selectedConversation.current === conversationId) {
        selectedConversation.current = null;
        ++messageFetch.current;
        setCurrentConversation(null);
        setMessages([]);
        setIsLoading(false);
      }
      
      toast.success('Conversation deleted');
    } catch (error) {
      console.error('Error deleting conversation:', error);
      toast.error('Failed to delete conversation');
    }
  }, [user]);

  // Load conversations on mount
  useEffect(() => {
    if (user) {
      fetchConversations();
    }
  }, [user, fetchConversations]);

  return {
    conversations,
    currentConversation,
    messages,
    isLoading,
    fetchConversations,
    createConversation,
    selectConversation,
    addMessage,
    addImageExchange,
    deleteConversation,
    setMessages
  };
}
