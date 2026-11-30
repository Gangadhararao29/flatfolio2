import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RecentApartmentsService } from '../services/recent-apartments.service';

@Component({
  selector: 'app-home-page',
  imports: [RouterLink],
  templateUrl: './home.page.html',
  styleUrl: './home.page.scss',
})
export class HomePage {
  protected readonly version = '2026.11';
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
      description: 'Set up apartments, control editor access, add monthly comments, and export detailed bills to CSV.',
    },
  ];
  private readonly recentApartmentStore = inject(RecentApartmentsService);
  protected readonly recentApartments = this.recentApartmentStore.items;
  protected readonly recentApartmentsError = this.recentApartmentStore.storageError;
}
