import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { SUPPORT_EMAIL } from '../app.config.constants';
import { Apartment } from '../models/models';
import { DataService } from '../services/data.service';
import { firebaseAuth } from '../services/firebase';
import { PermissionService } from '../services/permission.service';
import { SiteHeaderComponent } from '../shared/site-header/site-header.component';
import { ToastComponent } from '../toast/toast.component';

@Component({
  selector: 'app-admin-page',
  imports: [FormsModule, RouterLink, SiteHeaderComponent, ToastComponent],
  templateUrl: './admin.page.html',
  styleUrl: './admin.page.scss',
})
export class AdminPage implements OnInit, OnDestroy {
  protected readonly supportEmail = SUPPORT_EMAIL;
  protected readonly permissions = inject(PermissionService);
  private readonly router = inject(Router);
  private readonly data = inject(DataService);

  protected readonly user = signal<User | null>(null);
  protected readonly apartments = signal<Apartment[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly searchTerm = signal('');

  protected readonly isSuperAdmin = computed(() => {
    const u = this.user();
    return Boolean(u && this.permissions.isSuperAdmin(u.uid));
  });

  protected readonly totalFlats = computed(() =>
    this.apartments().reduce((sum, apartment) => sum + apartment.houses.length, 0),
  );

  protected readonly filteredApartments = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    if (!term) {
      return this.apartments();
    }
    return this.apartments().filter((apartment) => (
      [apartment.name, apartment.location, apartment.id]
        .some((value) => value.toLowerCase().includes(term))
    ));
  });

  private authSubscription?: () => void;
  private loadedForUid: string | null = null;
  private handlingInteractiveSignIn = false;

  ngOnInit(): void {
    this.authSubscription = onAuthStateChanged(firebaseAuth, (user) => {
      if (this.handlingInteractiveSignIn) {
        return;
      }
      if (user) {
        this.user.set(user);
        if (this.loadedForUid !== user.uid) {
          this.loadedForUid = user.uid;
          void this.loadMyApartments(user.uid, false);
        }
      } else {
        this.loadedForUid = null;
        this.user.set(null);
        this.apartments.set([]);
      }
    });
  }

  ngOnDestroy(): void {
    this.authSubscription?.();
  }

  protected clearError(): void {
    this.error.set('');
  }

  protected clearNotice(): void {
    this.notice.set('');
  }

  protected async signIn(): Promise<void> {
    this.error.set('');
    this.notice.set('');
    this.handlingInteractiveSignIn = true;
    try {
      const credential = await signInWithPopup(firebaseAuth, new GoogleAuthProvider());
      this.user.set(credential.user);
      this.loadedForUid = credential.user.uid;
      await this.loadMyApartments(credential.user.uid, true);
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      this.showError('Google sign-in failed.', error);
    } finally {
      this.handlingInteractiveSignIn = false;
    }
  }

  protected async signOut(): Promise<void> {
    try {
      await signOut(firebaseAuth);
      this.loadedForUid = null;
      this.user.set(null);
      this.apartments.set([]);
    } catch (error) {
      this.showError('Could not sign out.', error);
    }
  }

  private async loadMyApartments(uid: string, redirectAfterSignIn: boolean): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const apartments = await this.data.listApartmentsByAdmin(uid);
      this.apartments.set(apartments);

      if (redirectAfterSignIn && !this.permissions.isSuperAdmin(uid)) {
        if (apartments.length === 0) {
          await this.router.navigate(['/admin/apartments/new']);
        } else if (apartments.length === 1) {
          await this.router.navigate(['/', apartments[0].id]);
        }
      }
    } catch (error) {
      this.loadedForUid = null;
      this.showError('Could not load your apartments.', error);
    } finally {
      this.loading.set(false);
    }
  }

  private showError(message: string, error: unknown): void {
    console.error(message, error);
    this.notice.set('');
    this.error.set(`${message} ${error instanceof Error ? error.message : 'Please try again.'}`);
  }
}
