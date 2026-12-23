import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { APP_VERSION } from '../app.config.constants';
import { RecentApartmentsService } from '../services/recent-apartments.service';
import { SiteHeaderComponent } from '../shared/site-header/site-header.component';

export function parseApartmentLookupInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let candidate = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const segments = parsed.pathname.split('/').filter(Boolean);
      candidate = segments[0] ?? '';
    } catch {
      return null;
    }
  } else if (trimmed.includes('/')) {
    const segments = trimmed.split('/').filter(Boolean);
    candidate = segments[segments.length - 1] ?? '';
  }

  if (!candidate || candidate === 'admin' || !/^[a-zA-Z0-9_-]{3,128}$/.test(candidate)) {
    return null;
  }
  return candidate;
}

@Component({
  selector: 'app-home-page',
  imports: [FormsModule, RouterLink, SiteHeaderComponent],
  templateUrl: './home.page.html',
  styleUrl: './home.page.scss',
})
export class HomePage {
  protected readonly version = APP_VERSION;
  protected readonly changelogReleases = [
    {
      version: '2026.12',
      changes: [
        'Added a super admin dashboard for apartment management and ownership transfers',
        'Introduced role-based permissions and stronger Firestore access controls',
        'Added archived-apartment filters, improved transfer feedback, and refined admin UI styles',
      ],
    },
    {
      version: '2026.11',
      changes: [
        'Expanded billing with configurable expenses, allocation methods, and tanker multipliers',
        'Added detailed bill summaries and improved PDF exports with rupee support',
        'Refined apartment and admin workflows, payment visibility, and bill sharing',
      ],
    },
    {
      version: '2026.10',
      changes: [
        'Monthly bills with expense category breakdowns & live previews',
        'Pinned flat summary, collection progress, and WhatsApp/PDF sharing',
        'Apartment admin tools with safer confirmations and access controls',
      ],
    },
  ];
  protected readonly preview = {
    apartmentName: 'Maple Residency',
    location: 'Indiranagar',
    flatCount: 12,
    month: 'November 2026',
    totalExpenses: '₹ 74,500',
    categories: [
      { icon: 'bi-droplet', iconColor: 'expense-icon-green', label: 'Water', amount: '₹ 13,900' },
      { icon: 'bi-lightning-charge', iconColor: 'expense-icon-blue', label: 'Common electricity', amount: '₹ 11,000' },
      { icon: 'bi-stars', iconColor: 'expense-icon-amber', label: 'Other expenses', amount: '₹ 49,600' },
    ],
    flatNumber: '2B',
    flatTotal: '₹ 6,240',
    paymentStatus: 'Paid',
  };
  protected readonly features = [
    {
      icon: 'bi-calendar2-week',
      iconColor: 'feature-icon-green',
      number: '01 / MONTHLY BILLS',
      title: 'Every month, easy to follow',
      description: 'Review expense summaries, switch between saved months, and prepare upcoming bills.',
    },
    {
      icon: 'bi-speedometer2',
      iconColor: 'feature-icon-blue',
      number: '02 / FLEXIBLE CHARGES',
      title: 'Built around your building',
      description: 'Configure expense categories and allocate charges equally, by usage, or flat by flat.',
    },
    {
      icon: 'bi-grid-1x2',
      iconColor: 'feature-icon-amber',
      number: '03 / FLAT-WISE DETAILS',
      title: 'Clear totals and payment status',
      description: 'See each flat’s charges, custom monthly columns, and whether its bill is paid.',
    },
    {
      icon: 'bi-shield-check',
      iconColor: 'feature-icon-green',
      number: '04 / ADMIN & RECORDS',
      title: 'Manage with confidence',
      description: 'Set up apartments, control editor access, add monthly comments, and share bills as PDF or CSV.',
    },
  ];
  private readonly lookupInput = viewChild<ElementRef<HTMLInputElement>>('lookupInput');
  private readonly recentApartmentStore = inject(RecentApartmentsService);
  private readonly router = inject(Router);
  protected readonly recentApartments = this.recentApartmentStore.items;
  protected readonly recentApartmentsError = this.recentApartmentStore.storageError;
  protected readonly lookupError = signal('');
  protected apartmentLookup = '';

  protected openApartmentByLookup(): void {
    const apartmentId = parseApartmentLookupInput(this.apartmentLookup);
    if (!apartmentId) {
      this.lookupError.set('Enter a valid apartment ID or paste your Flatfolio link.');
      this.lookupInput()?.nativeElement.focus();
      return;
    }
    this.lookupError.set('');
    void this.router.navigate(['/', apartmentId]);
  }

  protected clearLookup(): void {
    this.apartmentLookup = '';
    this.lookupError.set('');
    this.lookupInput()?.nativeElement.focus();
  }

  protected removeRecentApartment(event: Event, apartmentId: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.recentApartmentStore.removeVisit(apartmentId);
  }
}
