'use client';

import * as React from 'react';
import Link from 'next/link';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';

// ── Badge ──────────────────────────────────────

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'secondary' | 'destructive' | 'outline' | 'success' | 'warning' | 'urgent';
}

export function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  const variants: Record<string, string> = {
    default: 'bg-forest-600 text-white',
    secondary: 'bg-ivory-200 text-text-secondary border border-border',
    destructive: 'bg-red-50 text-red-700 border border-red-200',
    outline: 'border border-border text-text-secondary bg-transparent',
    success: 'bg-forest-50 text-forest-700 border border-forest-200',
    warning: 'bg-amber-50 text-amber-700 border border-amber-200',
    urgent: 'bg-red-50 text-red-600 border border-red-200',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors',
        variants[variant],
        className
      )}
      {...props}
    />
  );
}

// ── Button ─────────────────────────────────────

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'destructive' | 'outline';
  size?: 'sm' | 'md' | 'lg';
}

type ButtonStyle = Pick<ButtonProps, 'variant' | 'size' | 'className'>;

function buttonClasses({ variant = 'primary', size = 'md', className }: ButtonStyle) {
  const variants: Record<string, string> = {
    primary:
      'bg-forest-600 text-white hover:bg-forest-700 active:bg-forest-800 shadow-sm',
    secondary:
      'bg-ivory-100 text-forest-700 hover:bg-ivory-200 border border-border',
    ghost: 'text-text-secondary hover:bg-ivory-100 hover:text-forest-700',
    destructive:
      'bg-red-50 text-red-700 hover:bg-red-100 border border-red-200',
    outline:
      'border border-border bg-white text-text hover:bg-ivory-50',
  };

  const sizes: Record<string, string> = {
    sm: 'h-8 px-3 text-sm gap-1.5',
    md: 'h-10 px-4 text-sm gap-2',
    lg: 'h-12 px-6 text-base gap-2.5',
  };
  return cn(
    'inline-flex items-center justify-center rounded-[var(--radius-md)] font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest-400 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer',
    variants[variant],
    sizes[size],
    className
  );
}

export function ButtonLink({ variant, size, className, ...props }: React.ComponentProps<typeof Link> & ButtonStyle) {
  return <Link {...props} className={buttonClasses({ variant, size, className })} />;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', disabled, ...props }, ref) => {
    return (
      <button
        ref={ref}
        disabled={disabled}
        className={buttonClasses({ variant, size, className })}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';

// ── Card ───────────────────────────────────────

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  hover?: boolean;
}

export function Card({ className, hover, ...props }: CardProps) {
  return (
    <div
      className={cn(
        'rounded-[var(--radius-lg)] border border-border bg-white shadow-xs',
        hover && 'hover:shadow-md hover:border-forest-200 transition-all duration-200',
        className
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-5 pt-5 pb-3', className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-5 pb-5', className)} {...props} />;
}

export function CardFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('px-5 py-3 border-t border-border-subtle flex items-center gap-3', className)}
      {...props}
    />
  );
}

// ── Input ──────────────────────────────────────

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, hint, id, ...props }, ref) => {
    const generatedId = React.useId();
    const inputId = id || generatedId;
    return (
      <div className="space-y-1.5">
        {label && (
          <label htmlFor={inputId} className="block text-sm font-medium text-text">
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${inputId}-error` : undefined}
          className={cn(
            'flex h-10 w-full rounded-[var(--radius-md)] border bg-white px-3 py-2 text-sm transition-colors',
            'placeholder:text-text-muted',
            'focus:outline-none focus:ring-2 focus:ring-forest-400 focus:border-forest-400',
            error ? 'border-red-300' : 'border-border',
            className
          )}
          {...props}
        />
        {error && <p id={`${inputId}-error`} role="alert" className="text-xs text-red-600">{error}</p>}
        {hint && !error && <p className="text-xs text-text-muted">{hint}</p>}
      </div>
    );
  }
);
Input.displayName = 'Input';

// ── Textarea ───────────────────────────────────

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, label, error, id, ...props }, ref) => {
    const generatedId = React.useId();
    const textareaId = id || generatedId;
    return (
      <div className="space-y-1.5">
        {label && (
          <label htmlFor={textareaId} className="block text-sm font-medium text-text">
            {label}
          </label>
        )}
        <textarea
          ref={ref}
          id={textareaId}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${textareaId}-error` : undefined}
          className={cn(
            'flex w-full rounded-[var(--radius-md)] border bg-white px-3 py-2 text-sm transition-colors min-h-[80px]',
            'placeholder:text-text-muted',
            'focus:outline-none focus:ring-2 focus:ring-forest-400 focus:border-forest-400',
            error ? 'border-red-300' : 'border-border',
            className
          )}
          {...props}
        />
        {error && <p id={`${textareaId}-error`} role="alert" className="text-xs text-red-600">{error}</p>}
      </div>
    );
  }
);
Textarea.displayName = 'Textarea';

// ── Select ─────────────────────────────────────

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  options: { value: string; label: string }[];
  placeholder?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, label, error, options, placeholder, id, ...props }, ref) => {
    const generatedId = React.useId();
    const selectId = id || generatedId;
    return (
      <div className="space-y-1.5">
        {label && (
          <label htmlFor={selectId} className="block text-sm font-medium text-text">
            {label}
          </label>
        )}
        <select
          ref={ref}
          id={selectId}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${selectId}-error` : undefined}
          className={cn(
            'flex h-10 w-full rounded-[var(--radius-md)] border bg-white px-3 py-2 text-sm transition-colors',
            'focus:outline-none focus:ring-2 focus:ring-forest-400 focus:border-forest-400',
            error ? 'border-red-300' : 'border-border',
            className
          )}
          {...props}
        >
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {error && <p id={`${selectId}-error`} role="alert" className="text-xs text-red-600">{error}</p>}
      </div>
    );
  }
);
Select.displayName = 'Select';

// ── Dialog ─────────────────────────────────────

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function Dialog({ open, onClose, title, children, footer }: DialogProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={value => {if (!value) onClose();}}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" />
        <DialogPrimitive.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white rounded-[var(--radius-xl)] shadow-lg w-[calc(100%-2rem)] max-w-lg max-h-[85vh] overflow-auto animate-fade-in">
          <div className="flex items-center justify-between px-6 py-4 border-b border-border-subtle">
            <DialogPrimitive.Title className="text-lg font-semibold text-text">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close aria-label="Close dialog" className="p-2 rounded-full focus-visible:outline-2">×</DialogPrimitive.Close>
          </div>
          <div className="px-6 py-4">{children}</div>
          {footer && <div className="px-6 py-3 border-t border-border-subtle flex justify-end gap-3">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// ── EmptyState ─────────────────────────────────

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
      {icon && <div className="text-text-muted mb-4">{icon}</div>}
      <h3 className="text-lg font-semibold text-text mb-2">{title}</h3>
      <p className="text-sm text-text-secondary max-w-sm mb-6">{description}</p>
      {action}
    </div>
  );
}

// ── Loading ────────────────────────────────────

export function LoadingSpinner({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center justify-center py-12', className)}>
      <div className="h-8 w-8 border-2 border-forest-200 border-t-forest-600 rounded-full animate-spin" />
    </div>
  );
}

// ── Progress bar ───────────────────────────────

export function ProgressBar({ value, max = 100, className }: { value: number; max?: number; className?: string }) {
  const pct = Number.isFinite(value) && Number.isFinite(max) && max > 0 ? Math.max(0, Math.min((value / max) * 100, 100)) : 0;
  return (
    <div role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className={cn('h-2 w-full bg-ivory-200 rounded-full overflow-hidden', className)}>
      <div
        className="h-full bg-forest-500 rounded-full transition-all duration-500"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

// ── Stats Card ─────────────────────────────────

interface StatCardProps {
  label: string;
  value: string | number;
  icon?: React.ReactNode;
  trend?: string;
  className?: string;
}

export function StatCard({ label, value, icon, trend, className }: StatCardProps) {
  return (
    <Card className={cn('p-5', className)}>
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-text-secondary">{label}</p>
          <p className="text-2xl font-bold text-text mt-1">{value}</p>
          {trend && <p className="text-xs text-forest-600 mt-1 font-medium">{trend}</p>}
        </div>
        {icon && <div className="text-forest-500 bg-forest-50 p-2.5 rounded-[var(--radius-md)]">{icon}</div>}
      </div>
    </Card>
  );
}

// ── Demo Banner ────────────────────────────────

export function DemoBanner() {
  return (
    <div className="bg-lime-50 border-b border-lime-200 px-4 py-2 text-center text-xs font-medium text-forest-700">
      🧪 Demo Mode — Data is stored locally in your browser and is not shared with other users.
    </div>
  );
}
