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
  protected readonly version = '0.0.0';
  private readonly recentApartmentStore = inject(RecentApartmentsService);
  protected readonly recentApartments = this.recentApartmentStore.items;
  protected readonly recentApartmentsError = this.recentApartmentStore.storageError;
}
