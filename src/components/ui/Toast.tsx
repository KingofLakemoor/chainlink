import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import { normalizeNotificationUrl } from '../../utils/notificationUrls';

interface Toast {
  id: string;
  title: string;
  body: string;
  url?: string;
}

interface ToastContextType {
  addToast: (toast: Omit<Toast, 'id'>) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const addToast = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = Math.random().toString(36).substr(2, 9);
    setToasts((prev) => [...prev, { ...toast, id }]);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ addToast }}>
      {children}
      <div className="fixed top-4 right-4 z-50 flex flex-col gap-2">
        <AnimatePresence>
          {toasts.map((toast) => (
            <ToastItem key={toast.id} toast={toast} onRemove={removeToast} />
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onRemove }: { toast: Toast; onRemove: (id: string) => void }) {
  const navigate = useNavigate();

  useEffect(() => {
    const timer = setTimeout(() => {
      onRemove(toast.id);
    }, 5000);
    return () => clearTimeout(timer);
  }, [toast.id, onRemove]);

  return (
    <div
      className="bg-[#18181B] border border-zinc-800 shadow-xl rounded-lg p-4 w-80 relative cursor-pointer transition-all duration-300 animate-in fade-in slide-in-from-top-2"
      onClick={() => {
        onRemove(toast.id);
        if (toast.url) {
          navigate(normalizeNotificationUrl(toast.url));
        }
      }}
    >
      <button 
        onClick={(e) => {
          e.stopPropagation();
          onRemove(toast.id);
        }}
        className="absolute top-2 right-2 text-zinc-400 hover:text-white"
      >
        <X size={16} />
      </button>
      <div className="flex items-start gap-3">
        {/* Simple app icon representation */}
        <div className="w-8 h-8 rounded bg-zinc-800 flex items-center justify-center text-sm font-bold text-white shrink-0">
          CL
        </div>
        <div className="flex-1 pr-4">
          <h4 className="font-medium text-white text-sm mb-1 leading-tight">{toast.title}</h4>
          <p className="text-zinc-400 text-xs leading-snug">{toast.body}</p>
        </div>
      </div>
    </div>
  );
}

export const useToast = () => {
  const context = useContext(ToastContext);
  if (context === undefined) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
};
