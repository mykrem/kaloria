import { Sparkles } from 'lucide-react';
import { EmptyState, PageHeader } from '../components/ui';

export function Placeholder({ title }: { title: string }) {
  return (
    <div>
      <PageHeader title={title} />
      <EmptyState icon={<Sparkles className="h-6 w-6" />} title="Hamarosan">
        Ez a funkció a következő mérföldkőben érkezik.
      </EmptyState>
    </div>
  );
}
