Component({
  options: {
    virtualHost: true
  },
  properties: {
    type: { type: String, value: 'primary' },
    size: { type: String, value: 'lg' },
    block: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
    loading: { type: Boolean, value: false },
    icon: { type: String, value: '' },
    iconSize: { type: Number, value: 32 }
  },
  methods: {
    onTap() {
      if (this.data.disabled || this.data.loading) return;
      this.triggerEvent('tap');
    }
  }
});
