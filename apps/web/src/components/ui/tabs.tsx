import { Tabs as TabsPrimitive } from 'radix-ui'
import type * as React from 'react'
import { SCROLL_FADE, useScrollFade } from '@/lib/use-scroll-fade'
import { cn } from '@/lib/utils'

function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn('flex min-w-0 flex-col gap-3', className)}
      {...props}
    />
  )
}

/** Geser tab aktif ke tengah kalau berada di luar layar. */
function centerActiveTab(el: HTMLElement) {
  const active = el.querySelector<HTMLElement>('[data-state="active"]')
  if (!active || el.scrollWidth <= el.clientWidth) return
  el.scrollTo({ left: active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2, behavior: 'smooth' })
}

/** Daftar tab yang bisa digeser; tepi yang menyembunyikan tab memudar, tab aktif ke tengah. */
function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  const ref = useScrollFade<HTMLDivElement>(centerActiveTab)
  return (
    <TabsPrimitive.List
      ref={ref}
      data-slot="tabs-list"
      className={cn(
        'no-scrollbar inline-flex w-fit max-w-full items-center gap-1 overflow-x-auto scroll-smooth rounded-full bg-muted p-1 text-muted-foreground',
        SCROLL_FADE,
        className,
      )}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm [&_svg]:size-4',
        className,
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn('flex-1 outline-none', className)}
      {...props}
    />
  )
}

export { Tabs, TabsContent, TabsList, TabsTrigger }
