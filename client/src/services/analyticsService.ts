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
      console.log('🎯 Starting to track product click:', { productId, productName });
      
      const analyticsRef = doc(db, 'analytics', productId);
      console.log('📊 Analytics ref created for collection: analytics, document:', productId);
      
      const analyticsDoc = await getDoc(analyticsRef);
      console.log('📖 Analytics document exists:', analyticsDoc.exists());
      
      if (analyticsDoc.exists()) {
        // Update existing click count
        const currentData = analyticsDoc.data();
        const newClickCount = currentData.clickCount + 1;
        console.log('⬆️ Updating existing analytics - current count:', currentData.clickCount, 'new count:', newClickCount);
        
        await updateDoc(analyticsRef, {
          clickCount: newClickCount,
          lastClicked: new Date().toISOString()
        });
        console.log('✅ Successfully updated analytics for product:', productId);
      } else {
        // Create new analytics record
        console.log('🆕 Creating new analytics record for product:', productId);
        
        await setDoc(analyticsRef, {
          productId,
          productName,
          clickCount: 1,
          lastClicked: new Date().toISOString()
        });
        console.log('✅ Successfully created new analytics for product:', productId);
      }
    } catch (error) {
      console.error('❌ Error tracking product click:', error);
      console.error('❌ Error details:', {
        code: error.code,
        message: error.message,
        productId,
        productName
      });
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