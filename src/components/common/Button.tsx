import React from "react";
import { LoaderCircle } from "lucide-react";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "outline" | "danger" | "amber" | "ghost";
  size?: "xs" | "sm" | "md" | "lg";
  icon?: React.ElementType;
  iconPosition?: "left" | "right";
  isLoading?: boolean;
  fullWidth?: boolean;
}

export const Button: React.FC<ButtonProps> = ({
  variant = "primary",
  size = "sm",
  icon: Icon,
  iconPosition = "left",
  isLoading = false,
  fullWidth = false,
  children,
  className = "",
  disabled,
  ...props
}) => {
  const baseStyles =
    "inline-flex items-center justify-center font-sans font-semibold transition-all duration-150 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-400/50 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none select-none active:scale-[0.98]";

  const variantStyles = {
    primary:
      "bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 border border-slate-900 dark:border-slate-100 shadow-xs",
    amber:
      "bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-600 shadow-xs",
    secondary:
      "bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 hover:border-slate-600 shadow-xs",
    outline:
      "bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500",
    danger:
      "bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 hover:border-rose-500/60",
    ghost:
      "bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/50 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-transparent",
  }[variant];

  const sizeStyles = {
    xs: "px-2 py-1 text-[11px] space-x-1",
    sm: "px-3 py-1.5 text-xs space-x-1.5",
    md: "px-4 py-2 text-xs space-x-2",
    lg: "px-5 py-2.5 text-sm space-x-2.5",
  }[size];

  const widthStyle = fullWidth ? "w-full" : "";

  return (
    <button
      disabled={disabled || isLoading}
      className={`${baseStyles} ${variantStyles} ${sizeStyles} ${widthStyle} ${className}`}
      {...props}
    >
      {isLoading ? (
        <LoaderCircle className="w-3.5 h-3.5 animate-spin shrink-0" />
      ) : (
        Icon && iconPosition === "left" && <Icon className="w-3.5 h-3.5 shrink-0" />
      )}
      <span>{children}</span>
      {!isLoading && Icon && iconPosition === "right" && (
        <Icon className="w-3.5 h-3.5 shrink-0" />
      )}
    </button>
  );
};
