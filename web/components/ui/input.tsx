import * as React from "react";

import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
          // `aria-invalid` alone paints the border, so a form that marks a
          // field for screen readers cannot forget to mark it on screen —
          // same pairing as `date-picker.tsx`. Call sites that also pass their
          // own red border (event-form's `cls`) stay unchanged: identical
          // declarations.
          "aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive",
          // A number input's spinner is a real layout box pinned to the inline
          // end, so `text-center` centres the value in what the arrows leave
          // behind — the digits sit visibly left of the box, and a stat grid of
          // them reads as crooked. Dropped only where the caller asked for
          // centring: elsewhere the value is flush left and the arrows cost it
          // nothing, and a grid whose cells have no room for a spinner is
          // exactly where losing it hurts least (the number is typed, and
          // `min`/`max` still hold).
          type === "number" && className?.includes("text-center") && "stepper-none",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
