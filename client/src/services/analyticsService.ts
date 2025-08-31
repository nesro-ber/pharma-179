import { collection, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

export interface ProductAnalytics {
  productId: string;
  productName: string;
  clickCount: number;
  lastClicked: string;
}

export const analyticsService = {
  // Track a product click
  async trackProductClick(productId: string, productName: string): Promise<void> {
    try {
      const analyticsRef = doc(db, 'analytics', productId);
      const analyticsDoc = await getDoc(analyticsRef);
      
      if (analyticsDoc.exists()) {
        // Update existing click count
        await updateDoc(analyticsRef, {
          clickCount: analyticsDoc.data().clickCount + 1,
          lastClicked: new Date().toISOString()
        });
      } else {
        // Create new analytics record
        await setDoc(analyticsRef, {
          productId,
          productName,
          clickCount: 1,
          lastClicked: new Date().toISOString()
        });
      }
    } catch (error) {
      console.error('Error tracking product click:', error);
    }
  },

  // Get most searched/clicked products
  async getMostSearchedProducts(limitCount: number = 10): Promise<ProductAnalytics[]> {
    try {
      const { getDocs, query, orderBy, limit } = await import('firebase/firestore');
      const analyticsQuery = query(
        collection(db, 'analytics'),
        orderBy('clickCount', 'desc'),
        limit(limitCount)
      );
      
      const querySnapshot = await getDocs(analyticsQuery);
      const analytics: ProductAnalytics[] = [];
      
      querySnapshot.forEach((doc) => {
        analytics.push({ ...doc.data() } as ProductAnalytics);
      });
      
      return analytics;
    } catch (error) {
      console.error('Error getting analytics:', error);
      return [];
    }
  },

  // Delete analytics data for a product
  async deleteProductAnalytics(productId: string): Promise<void> {
    try {
      const { deleteDoc } = await import('firebase/firestore');
      const analyticsRef = doc(db, 'analytics', productId);
      await deleteDoc(analyticsRef);
      console.log(`Analytics deleted for product: ${productId}`);
    } catch (error) {
      console.error('Error deleting product analytics:', error);
      // Don't throw error to not block product deletion if analytics deletion fails
    }
  }
};