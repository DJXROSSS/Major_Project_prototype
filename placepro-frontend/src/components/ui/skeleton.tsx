import { cn } from "@/lib/utils"

/**
 * Render the skeleton component. Forward additional props to div. Apply the shared component styling.
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("bg-accent animate-pulse rounded-md", className)}
      {...props}
    />
  )
}

export { Skeleton }
