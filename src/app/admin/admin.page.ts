import { Component, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { firebaseApp } from '../services/firebase';
import { DataService } from '../services/data.service';
import { Apartment } from '../models/models';
import { ToastComponent } from '../toast/toast.component';

const ADMIN_EMAIL = 'gangadhararao29@gmail.com';
const auth = getAuth(firebaseApp);

@Component({
  selector: 'app-admin-page',
  imports: [FormsModule, RouterLink, ToastComponent],
  templateUrl: './admin.page.html',
  styleUrl: './admin.page.scss',
})
export class AdminPage implements OnInit, OnDestroy {
  protected readonly user = signal<User | null>(null);
  protected readonly apartments = signal<Apartment[]>([]);
  protected readonly editorTokens = signal(new Map<string, string>());
  protected readonly visibleCodes = signal(new Set<string>());
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected searchTerm = '';

  private authSubscription?: () => void;

  constructor(private readonly data: DataService) {}

  ngOnInit(): void {
    this.authSubscription = onAuthStateChanged(auth, (user) => {
      if (user?.email?.toLowerCase() === ADMIN_EMAIL) {
        this.user.set(user);
        void this.loadApartments();
      } else {
        this.user.set(null);
        if (user) {
          void signOut(auth);
          this.error.set(`Only ${ADMIN_EMAIL} can access apartment administration.`);
        }
      }
    });
  }

  ngOnDestroy(): void {
    this.authSubscription?.();
  }

  protected filteredApartments(): Apartment[] {
    const term = this.searchTerm.trim().toLowerCase();
    if (!term) {
      return this.apartments();
    }
    return this.apartments().filter((apartment) => (
      [apartment.name, apartment.location, apartment.id]
        .some((value) => value.toLowerCase().includes(term))
    ));
  }

  protected clearError(): void {
    this.error.set('');
  }

  protected clearNotice(): void {
    this.notice.set('');
  }

  protected tokenVisible(apartmentId: string): boolean {
    return this.visibleCodes().has(apartmentId);
  }

  protected maskedCode(code: string): string {
    return '*'.repeat(code.length);
  }

  protected toggleCodeVisibility(apartmentId: string): void {
    this.visibleCodes.update((current) => {
      const next = new Set(current);
      if (next.has(apartmentId)) {
        next.delete(apartmentId);
      } else {
        next.add(apartmentId);
      }
      return next;
    });
  }

  protected copyCode(apartmentId: string): void {
    const code = this.editorTokens().get(apartmentId);
    if (!code) {
      this.error.set('No active access code is available for this apartment.');
      return;
    }
    if (!navigator.clipboard) {
      this.error.set('Clipboard access is unavailable in this browser; select and copy the code manually.');
      return;
    }

    void navigator.clipboard.writeText(code).then(
      () => this.notice.set('Access code copied. Store it safely.'),
      (error: unknown) => this.showError('Could not copy the access code.', error),
    );
  }

  protected async signIn(): Promise<void> {
    this.error.set('');
    try {
      const credential = await signInWithPopup(auth, new GoogleAuthProvider());
      if (credential.user.email?.toLowerCase() !== ADMIN_EMAIL) {
        await signOut(auth);
        this.error.set(`Sign in with the administrator account ${ADMIN_EMAIL}.`);
        return;
      }
      this.user.set(credential.user);
      await this.loadApartments();
    } catch (error) {
      this.showError('Google sign-in failed.', error);
    }
  }

  protected async signOut(): Promise<void> {
    try {
      await signOut(auth);
      this.user.set(null);
      this.apartments.set([]);
      this.editorTokens.set(new Map());
      this.visibleCodes.set(new Set());
    } catch (error) {
      this.showError('Could not sign out.', error);
    }
  }

  private async loadApartments(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const apartments = await this.data.listApartments();
      const editorTokens = await this.data.listEditorTokens(apartments);
      this.apartments.set(apartments);
      this.editorTokens.set(editorTokens);
      this.visibleCodes.set(new Set());
    } catch (error) {
      this.showError('Could not load apartments and access codes.', error);
    } finally {
      this.loading.set(false);
    }
  }

  private showError(message: string, error: unknown): void {
    console.error(message, error);
    this.error.set(`${message} ${error instanceof Error ? error.message : 'Please try again.'}`);
  }
}
