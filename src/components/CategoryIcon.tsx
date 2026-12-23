import {
  Briefcase,
  Car,
  Coffee,
  Film,
  Gift,
  GraduationCap,
  HeartPulse,
  Home,
  Plane,
  Repeat,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Tag,
  TrendingUp,
  Utensils,
  Wrench,
  Zap,
} from 'lucide-react';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  utensils: Utensils,
  car: Car,
  'shopping-bag': ShoppingBag,
  'shopping-cart': ShoppingCart,
  home: Home,
  zap: Zap,
  film: Film,
  'heart-pulse': HeartPulse,
  'graduation-cap': GraduationCap,
  plane: Plane,
  repeat: Repeat,
  sparkles: Sparkles,
  'trending-up': TrendingUp,
  tag: Tag,
  briefcase: Briefcase,
  coffee: Coffee,
  smartphone: Smartphone,
  gift: Gift,
  shield: Shield,
  wrench: Wrench,
};

export function CategoryIcon({
  name,
  className = 'w-4 h-4',
}: {
  name?: string | null;
  className?: string;
}) {
  const Icon = (name && ICON_MAP[name]) || Tag;
  return <Icon className={className} />;
}
