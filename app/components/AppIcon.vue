<script setup lang="ts">
import {
  ArrowRight,
  Atom,
  BookOpen,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Compass,
  Download,
  Dices,
  FileImage,
  Heart,
  Grid2X2,
  HelpCircle,
  History,
  House,
  ImagePlus,
  Info,
  ListTodo,
  LogIn,
  Maximize,
  MessageSquare,
  Minimize,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Send,
  Settings,
  Share2,
  ShieldCheck,
  Sigma,
  Sparkles,
  SlidersHorizontal,
  Eye,
  EyeOff,
  Square,
  Trash2,
  Upload,
  UserRound,
  X,
} from '@lucide/vue'

const icons = {
  home: House,
  compass: Compass,
  book: BookOpen,
  review: BookOpen,
  notes: Pencil,
  graph: Share2,
  sparkles: Sparkles,
  filter: SlidersHorizontal,
  stop: Square,
  eye: Eye,
  eyeOff: EyeOff,
  user: UserRound,
  camera: Camera,
  history: History,
  arrowRight: ArrowRight,
  chevron: ChevronRight,
  chevronLeft: ChevronLeft,
  clock: Clock3,
  tasks: ListTodo,
  copy: Copy,
  download: Download,
  image: FileImage,
  heart: Heart,
  help: HelpCircle,
  imagePlus: ImagePlus,
  info: Info,
  login: LogIn,
  message: MessageSquare,
  pencil: Pencil,
  plus: Plus,
  rotate: RotateCw,
  search: Search,
  send: Send,
  expand: Maximize,
  collapse: Minimize,
  share: Share2,
  settings: Settings,
  shield: ShieldCheck,
  trash: Trash2,
  upload: Upload,
  close: X,
  check: Check,
  sigma: Sigma,
  matrix: Grid2X2,
  dice: Dices,
  atom: Atom,
}

withDefaults(defineProps<{ name: keyof typeof icons; size?: number }>(), { size: 20 })
</script>

<template>
  <svg
    v-if="name === 'review' || name === 'notes' || name === 'graph'"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    class="app-icon"
    aria-hidden="true"
  >
    <template v-if="name === 'review'">
      <path
        d="M7 3.5H4.5a2 2 0 0 0-2 2V19a1.5 1.5 0 0 1 1.5-1.5h4c1.5 0 2.5.5 4 1.5 1.5-1 2.5-1.5 4-1.5h4a1.5 1.5 0 0 1 1.5 1.5v-8M12 11v8"
      />
      <path d="M12.5 6a4.5 4.5 0 1 1 1 3.5M12.5 2.5V6H16" />
    </template>
    <template v-else-if="name === 'notes'">
      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6M7 8h4M7 12h2" />
      <path d="m13 15 1-4L20 5a1.4 1.4 0 0 1 2 2l-6 6-3 2ZM18.5 6.5l2 2" />
    </template>
    <template v-else>
      <path d="m6 7 5 4M15 11l3-5M7 19l4-4M15 15l3 3" />
      <circle cx="4" cy="5" r="3" />
      <circle cx="13" cy="13" r="3" />
      <circle cx="20" cy="4" r="2" />
      <circle cx="5" cy="21" r="2" />
      <circle cx="20" cy="20" r="3" />
    </template>
  </svg>
  <component
    :is="icons[name]"
    v-else
    :size="size"
    :stroke-width="1.7"
    class="app-icon"
    :style="name === 'heart' ? { color: '#d73552' } : undefined"
    aria-hidden="true"
  />
</template>
