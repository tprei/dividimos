import { cva, type VariantProps } from "class-variance-authority"

const buttonVariants = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center rounded-panel border border-transparent bg-clip-padding text-sm font-semibold whitespace-nowrap transition-colors motion-safe:transition-transform outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 data-waiting:opacity-100 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground [a]:hover:bg-primary/80 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 data-waiting:bg-primary data-waiting:text-primary-foreground",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-muted text-foreground hover:bg-muted/80 aria-expanded:bg-muted aria-expanded:text-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive-text hover:bg-destructive/20 focus-visible:border-destructive focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30",
        whatsapp:
          "bg-whatsapp text-whatsapp-ink hover:bg-whatsapp-hover disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
        link: "text-primary-text underline-offset-4 hover:underline",
      },
      size: {
        default: "h-11 gap-2 px-4",
        sm: "h-11 gap-1.5 px-3",
        lg: "h-11 gap-2 px-4 text-base",
        icon: "size-11 motion-safe:active:scale-[0.92]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

type ButtonVariantsProps = VariantProps<typeof buttonVariants>

export { buttonVariants, type ButtonVariantsProps }
